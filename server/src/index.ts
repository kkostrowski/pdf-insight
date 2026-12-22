import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { hasEnoughContent, MAX_TEXT_CHARS } from '../../shared/limits';
import { AnalyzeRequestSchema, OcrRequestSchema } from '../../shared/schema';
import { analyzePages } from './analyze';
import { config } from './config';
import { HttpError, readJsonBody, sendJson } from './http';
import { ocrPages } from './ocr';
import { llmProvider, ocrProvider } from './providers';
import { checkOcrPages, checkRateLimit } from './rateLimit';

// Backend PDF Insight: mały serwer-pośrednik między stroną a usługą AI.
// Po co istnieje: GitHub Pages hostuje tylko pliki, a klucz API nie może trafić do przeglądarki.
// Serwer zna klucz, pilnuje limitów i przepuszcza tylko dwa rodzaje żądań: /ocr i /analyze.

/** Zapisuje jedną linię dziennika. Tylko dane techniczne, nigdy treść dokumentu. */
function log(entry: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify({ time: new Date().toISOString(), ...entry })}\n`);
}

/**
 * Nagłówki CORS: mówią przeglądarce, która strona może czytać odpowiedzi tego API.
 * Zgodę dostaje tylko strona z listy dozwolonych (domena demo).
 */
function corsHeaders(origin: string | undefined): Record<string, string> {
  if (!origin || !config.allowedOrigins.includes(origin)) return { Vary: 'Origin' };
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
}

/** Adres IP klienta. Nginx wpisuje go do nagłówka X-Real-IP; klient nie może go podrobić. */
function clientIp(req: IncomingMessage): string {
  const header = req.headers['x-real-ip'];
  return (Array.isArray(header) ? header[0] : header) ?? req.socket.remoteAddress ?? 'unknown';
}

/** Zamienia liczbę sekund na tekst "za 40 s" albo "za 3 min". */
function waitText(seconds: number): string {
  return seconds < 90 ? `za ${seconds} s` : `za ${Math.ceil(seconds / 60)} min`;
}

/**
 * /ocr: przyjmuje obrazy stron (jedną paczkę dokumentu), zwraca rozpoznany tekst z układem
 * każdej strony. Numer strony dokumentu zna tylko ta funkcja: usługa OCR dostaje obrazy
 * w kolejności, a wynik wraca pod numerem, pod którym przeglądarka przysłała dany obraz.
 */
async function handleOcr(
  req: IncomingMessage,
  gone: AbortSignal,
  ip: string,
): Promise<{ body: unknown; info: object }> {
  const parsed = OcrRequestSchema.safeParse(await readJsonBody(req, config.maxOcrBodyBytes));
  if (!parsed.success) {
    throw new HttpError(400, 'INVALID_REQUEST', 'Nieprawidłowe dane stron do rozpoznania.');
  }
  const sent = parsed.data.pages;
  // Ten sam numer strony dwa razy w jednej paczce: nie wiadomo, który obraz jest właściwy.
  if (new Set(sent.map(({ page }) => page)).size !== sent.length) {
    throw new HttpError(400, 'INVALID_REQUEST', 'Numery stron w żądaniu powtarzają się.');
  }
  const wait = checkOcrPages(ip, sent.length);
  if (wait !== null) {
    throw new HttpError(
      429,
      'RATE_LIMITED',
      `Wyczerpany dzienny limit stron do odczytu obrazu. Spróbuj ponownie ${waitText(wait)}.`,
      wait,
    );
  }
  const { pages, timing } = await ocrPages(
    sent.map(({ image }) => image),
    gone,
  );
  const results = sent.map(({ page }, index) => ({ page, ...pages[index] }));
  // "ok" zostaje dla starszej wersji strony: prawda tylko wtedy, gdy usługa poprawnie
  // odpowiedziała (treścią albo pustą stroną). Nowa wersja czyta dokładniejsze "status".
  const count = (status: string) => results.filter((result) => result.status === status).length;
  return {
    body: {
      pages: results.map(({ page, status, blocks }) => ({
        page,
        status,
        ok: status === 'read' || status === 'empty',
        blocks,
      })),
      timing,
    },
    info: {
      pages: results.length,
      empty: count('empty'),
      incomplete: count('incomplete'),
      failed: count('failed'),
      retried: timing.retried,
      queueMs: timing.queueMs,
      packMs: timing.packMs,
      singleMs: timing.singleMs,
    },
  };
}

/** /analyze: przyjmuje tekst stron, zwraca sprawdzony wynik modelu AI. */
async function handleAnalyze(
  req: IncomingMessage,
  gone: AbortSignal,
): Promise<{ body: unknown; info: object }> {
  const parsed = AnalyzeRequestSchema.safeParse(
    await readJsonBody(req, config.maxAnalyzeBodyBytes),
  );
  if (!parsed.success) {
    throw new HttpError(400, 'INVALID_REQUEST', 'Nieprawidłowe dane dokumentu.');
  }
  const pages = parsed.data.pages;
  const chars = pages.reduce((sum, page) => sum + page.text.length, 0);
  if (chars > MAX_TEXT_CHARS) {
    throw new HttpError(413, 'TOO_LARGE', 'Dokument zawiera za dużo tekstu do analizy.');
  }
  if (!hasEnoughContent(pages.map((page) => page.text).join(' '))) {
    throw new HttpError(422, 'TOO_SHORT', 'W dokumencie jest za mało treści do analizy.');
  }
  // Mierzymy każde pytanie do modelu: jego rodzaj i czas. Zwykły dokument to 4 pytania,
  // każde ponad to jest ponowieniem po złej odpowiedzi albo kolejną częścią długiego tekstu.
  const questions: Array<{ question: string; ms: number }> = [];
  const { result, chunks } = await analyzePages(pages, async (messages, reasoning, question) => {
    const asked = Date.now();
    try {
      return await llmProvider.completeJson(messages, reasoning, gone);
    } finally {
      questions.push({ question, ms: Date.now() - asked });
    }
  });
  return {
    body: { model: llmProvider.model, chunks, result, questions },
    info: {
      pages: pages.length,
      chars,
      chunks,
      calls: questions.length,
      // Same nazwy pytań i milisekundy, np. "description:7600 checks:4500".
      questions: questions.map(({ question, ms }) => `${question}:${ms}`).join(' '),
      discrepancies: result.discrepancies?.length,
      relations: result.relations?.length,
      deadlines: result.deadlines?.length,
      pairs: result.consistency?.pairs,
      parts: result.consistency?.parts,
    },
  };
}

/** Obsługa jednego żądania: kolejno CORS, adres, pochodzenie, limit żądań, właściwa praca. */
async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const started = Date.now();
  const origin = req.headers.origin;
  const cors = corsHeaders(origin);
  const path = (req.url ?? '/').split('?')[0];
  let status = 200;
  let code = 'OK';
  let info: object = {};
  // Gdy klient zamknie połączenie przed odpowiedzią (anulował analizę), przerywamy
  // rozpoczęte wywołania usług AI, żeby nie płacić za wynik, którego nikt nie odbierze.
  const gone = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) gone.abort();
  });

  try {
    // Przeglądarka przed właściwym żądaniem pyta metodą OPTIONS, czy wolno jej je wysłać.
    if (req.method === 'OPTIONS') {
      status = 204;
      res.writeHead(204, cors);
      res.end();
      return;
    }
    if (req.method === 'GET' && path === '/health') {
      sendJson(res, 200, { ok: true, model: llmProvider.model }, cors);
      return;
    }
    if (req.method !== 'POST' || (path !== '/ocr' && path !== '/analyze')) {
      throw new HttpError(404, 'NOT_FOUND', 'Nie ma takiego adresu.');
    }
    // CORS chroni tylko w przeglądarce, więc dodatkowo sami odrzucamy obce pochodzenie.
    // Skrypt może ten nagłówek podrobić; przed nim chronią limity żądań i rozmiaru.
    if (!origin || !config.allowedOrigins.includes(origin)) {
      throw new HttpError(403, 'FORBIDDEN', 'Żądanie z niedozwolonej domeny.');
    }
    const ip = clientIp(req);
    const wait = checkRateLimit(ip, path);
    if (wait !== null) {
      throw new HttpError(
        429,
        'RATE_LIMITED',
        `Zbyt wiele analiz w krótkim czasie. Spróbuj ponownie ${waitText(wait)}.`,
        wait,
      );
    }

    const outcome =
      path === '/ocr'
        ? await handleOcr(req, gone.signal, ip)
        : await handleAnalyze(req, gone.signal);
    info = outcome.info;
    sendJson(res, 200, outcome.body, cors);
  } catch (error) {
    const known = error instanceof HttpError;
    status = known ? error.status : 500;
    code = known ? error.code : 'INTERNAL';
    const message = known ? error.message : 'Wystąpił nieoczekiwany błąd serwera.';
    const retryAfterSec = known ? error.retryAfterSec : undefined;
    const headers = retryAfterSec ? { ...cors, 'Retry-After': String(retryAfterSec) } : cors;
    if (!res.headersSent) {
      sendJson(res, status, { error: { code, message, retryAfterSec } }, headers);
    }
    if (!known) info = { detail: error instanceof Error ? error.message : 'unknown' };
  } finally {
    log({ method: req.method, path, status, code, ms: Date.now() - started, ...info });
  }
}

if (!ocrProvider.ready || !llmProvider.ready) {
  log({ fatal: 'Brak klucza API dostawcy AI. Serwer nie wystartuje bez klucza.' });
  process.exit(1);
}

// Serwer słucha tylko na adresie lokalnym. Z internetu dostępny jest wyłącznie przez Nginx.
createServer((req, res) => {
  void handle(req, res);
}).listen(config.port, '127.0.0.1', () => {
  log({
    started: true,
    port: config.port,
    ocr: ocrProvider.name,
    llm: llmProvider.name,
    model: llmProvider.model,
    effort: config.effort,
  });
});
