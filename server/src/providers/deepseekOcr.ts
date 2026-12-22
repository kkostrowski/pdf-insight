import type { OcrBlock } from '../../../shared/schema';
import { config } from '../config';
import { packJpegsAsPdf } from '../pdfPack';
import { ProviderError, type OcrPageOutcome, type OcrProvider } from './types';

// Adapter OCR dla usługi DeepSeek.
// To jedyny plik, który zna adres tej usługi i format jej odpowiedzi. Na zewnątrz oddaje
// bloki we wspólnym formacie aplikacji (rodzaj, prostokąt 0–1000, czysty tekst).

const OCR_URL = 'https://api.deepseek.com/v1/tools/ocr';

// Format odpowiedzi DeepSeek: <｜ref｜>rodzaj<｜/ref｜><｜box｜>[[x1,y1,x2,y2]]<｜/box｜> tekst bloku
const BLOCK_PATTERN =
  /<｜ref｜>(.*?)<｜\/ref｜><｜box｜>\[\[(\d+),\s*(\d+),\s*(\d+),\s*(\d+)\]\]<｜\/box｜>([\s\S]*?)(?=<｜ref｜>|$)/g;

/** Tłumaczenie nazw bloków DeepSeek na rodzaje używane w aplikacji. */
const TYPE_MAP: Record<string, OcrBlock['type']> = {
  title: 'title',
  text: 'text',
  list: 'list',
  table: 'table',
  table_caption: 'caption',
  image_caption: 'caption',
  header: 'header',
  footer: 'footer',
  page_footnote: 'footnote',
  table_footnote: 'footnote',
  image: 'image',
};

/**
 * Czyści tekst bloku: tabele przychodzą jako HTML, więc wiersz tabeli zamieniamy na jedną
 * linię, a komórki rozdzielamy znakiem "|". Pozostałe znaczniki usuwamy.
 * Odnośniki przypisów przychodzą w notacji matematycznej, np. \( ^{1} \): zostawiamy samo "1".
 */
export function cleanOcrText(text: string): string {
  return text
    .replace(/\\\(\s*[\^_]\{([^}]*)\}\s*\\\)/g, '$1')
    .replace(/<\/tr>/gi, '\n')
    .replace(/<\/t[dh]>/gi, ' | ')
    .replace(/<｜[^｜]*｜>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/ \| *\n/g, '\n')
    .replace(/ *\n */g, '\n')
    .trim();
}

/**
 * Rozbiera surową odpowiedź DeepSeek na bloki we wspólnym formacie.
 * Gdy usługa zwróci sam tekst bez znaczników bloków, oddajemy jeden blok na całą stronę.
 */
export function parseDeepseekBlocks(raw: string): OcrBlock[] {
  const blocks = [...raw.matchAll(BLOCK_PATTERN)].map((match): OcrBlock => ({
    type: TYPE_MAP[match[1].trim()] ?? 'other',
    box: [Number(match[2]), Number(match[3]), Number(match[4]), Number(match[5])],
    text: cleanOcrText(match[6]),
  }));
  if (blocks.length > 0) return blocks;
  const text = cleanOcrText(raw);
  return text ? [{ type: 'text', box: [0, 0, 1000, 1000], text }] : [];
}

/** Czy wartość jest obiektem (a nie np. liczbą, tekstem albo null). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Wynik jednej strony z odpowiedzi: treść, pusto, ucięte albo błąd. */
function readPage(page: Record<string, unknown>): OcrPageOutcome {
  if (page.error) return { status: 'failed' };
  if (page.finish_reason === 'length') return { status: 'incomplete' };
  // Tylko poprawnie zakończona strona z polem tekstowym jest odpowiedzią, której ufamy.
  if (page.finish_reason !== 'stop' || typeof page.text !== 'string') return { status: 'failed' };
  const blocks = parseDeepseekBlocks(page.text);
  return blocks.length > 0 ? { status: 'read', blocks } : { status: 'empty' };
}

/**
 * Zamienia odpowiedź DeepSeek na wynik każdej z "expected" wysłanych stron, w kolejności
 * wysłania. Działa dla jednego obrazu i dla pliku wielostronicowego.
 *
 * Usługa po rozpoczęciu rozpoznawania zawsze odpowiada kodem 200, także gdy coś poszło źle.
 * Najgroźniejsza pomyłka to przypisanie tekstu nie tej stronie, dlatego zasady są ścisłe:
 *  - obiekt "error", brak listy stron albo "page_count" inne niż liczba wysłanych stron:
 *    żadna strona nie jest odczytana,
 *  - przy wielu stronach każda zwrócona pozycja musi mieć własny numer "index" (od 0),
 *    całkowity, w zakresie i niepowtórzony. Jedna pozycja bez numeru, pusta, z powtórzonym
 *    albo obcym numerem oznacza, że nie wiemy, która treść jest czyja: odrzucamy całą
 *    odpowiedź. Nigdy nie zgadujemy numeru z kolejności na liście,
 *  - brak numeru wolno przyjąć tylko wtedy, gdy wysłano jedną stronę i wróciła jedna,
 *  - strona, której przy poprawnych numerach po prostu nie ma na liście, jest jednoznacznym
 *    brakiem: tylko ona dostaje wynik "failed" i tylko ją trzeba ponowić,
 *  - "finish_reason" inne niż "stop" oznacza ucięty albo nieudany odczyt tej strony,
 *  - dopiero poprawnie zakończona strona bez tekstu jest wynikiem "pustym".
 */
export function readDeepseekResponse(data: unknown, expected: number): OcrPageOutcome[] {
  const rejected = (): OcrPageOutcome[] =>
    Array.from({ length: expected }, () => ({ status: 'failed' }));
  if (!isRecord(data) || data.error || !Array.isArray(data.pages)) return rejected();
  const pages: unknown[] = data.pages;
  const count = data.page_count;
  if (count !== undefined && count !== null && count !== expected) return rejected();
  if (pages.length > expected) return rejected();

  if (expected === 1) {
    const page = pages[0];
    if (pages.length !== 1 || !isRecord(page)) return rejected();
    return page.index === undefined || page.index === 0 ? [readPage(page)] : rejected();
  }

  const outcomes = rejected();
  const seen = new Set<number>();
  for (const page of pages) {
    if (!isRecord(page)) return rejected();
    const index = page.index;
    if (typeof index !== 'number' || !Number.isInteger(index)) return rejected();
    if (index < 0 || index >= expected || seen.has(index)) return rejected();
    seen.add(index);
    outcomes[index] = readPage(page);
  }
  return outcomes;
}

export const deepseekOcr: OcrProvider = {
  name: 'deepseek-ocr',
  ready: Boolean(config.deepseekApiKey),

  /**
   * Jedno wywołanie usługi. Jedną stronę wysyłamy jako obraz JPEG, kilka stron jako jeden
   * plik PDF złożony z tych samych obrazów (bez przeliczania pikseli i bez warstwy tekstu).
   * Plik idzie jako dane binarne. Numery stron dokumentu zna tylko nasz serwer: usługa
   * dostaje strony w kolejności i oddaje ich pozycje, które sprawdza readDeepseekResponse.
   */
  async recognize(jpegs, signal) {
    const single = jpegs.length === 1;
    const file = single
      ? new Blob([jpegs[0]], { type: 'image/jpeg' })
      : new Blob([packJpegsAsPdf(jpegs)], { type: 'application/pdf' });
    const form = new FormData();
    form.append('purpose', 'rich_layout_recognition');
    form.append('file', file, single ? 'page.jpg' : 'pages.pdf');

    const response = await fetch(OCR_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.deepseekApiKey}` },
      body: form,
      // Nie idziemy za przekierowaniem: klucz API nie może trafić pod inny adres.
      redirect: 'error',
      signal,
    });
    if (!response.ok) {
      // Kody 4xx (poza "za dużo żądań" i "za długo") oznaczają błąd, którego ponowienie nie naprawi.
      const permanent =
        response.status >= 400 && response.status < 500 && ![408, 429].includes(response.status);
      throw new ProviderError(`OCR HTTP ${response.status}`, permanent);
    }
    return readDeepseekResponse(await response.json(), jpegs.length);
  },
};
