import type { z } from 'zod';
import { CHUNK_CHARS, SINGLE_CALL_CHARS } from '../../shared/limits';
import {
  CheckSchema,
  ChecksSchema,
  ChunkDescriptionSchema,
  DescriptionSchema,
  DISCREPANCY_KINDS,
  NumbersSchema,
  OverviewSchema,
  type ChunkResponse,
  type ModelResponse,
  type PageText,
  type ReportedDiscrepancy,
} from '../../shared/schema';
import { HttpError } from './http';
import { llmProvider } from './providers';
import type { ChatMessage } from './providers/types';
import {
  buildDescriptionMessages,
  buildDiscrepancyMessages,
  buildLanguageFixMessages,
  buildNumbersMessages,
  buildOverviewMessages,
} from './prompt';

/** Ile fragmentów długiego dokumentu analizujemy naraz (każdy to trzy pytania do modelu). */
const CHUNK_CONCURRENCY = 4;

/**
 * Jak długo, licząc od zadania pytań, czekamy na odpowiedź o rozbieżnościach (zwykle ok. 7 s).
 * To dodatek do wymagań briefu, więc nie może opóźnić wyniku ponad limit 30 sekund.
 */
const DISCREPANCY_WAIT_MS = 15_000;

/**
 * Funkcja pytająca model; "reasoning" = czy model ma się namyślać.
 * Podmieniana w testach na udawaną, żeby nie wołać prawdziwego AI.
 */
type Ask = (messages: ChatMessage[], reasoning: boolean) => Promise<string>;

/** Domyślnie pytamy dostawcę wybranego w ustawieniach serwera (folder providers). */
const askProvider: Ask = (messages, reasoning) => llmProvider.completeJson(messages, reasoning);

/**
 * Wyciąga obiekt JSON z odpowiedzi modelu.
 * Modele czasem otaczają JSON blokiem kodu (```json ... ```), dlatego bierzemy
 * wszystko od pierwszej klamry { do ostatniej }.
 */
export function parseJsonObject(content: string): unknown {
  const start = content.indexOf('{');
  const end = content.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('brak obiektu JSON');
  return JSON.parse(content.slice(start, end + 1));
}

/** Zamienia listę błędów walidacji na krótki opis, który odsyłamy modelowi przy ponowieniu. */
function describeIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 8)
    .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('; ');
}

/**
 * Pyta model i sprawdza odpowiedź schematem.
 * Reguła z briefu: po błędnej odpowiedzi dokładnie JEDNA ponowna próba, potem błąd.
 * Przy ponowieniu model dostaje swoją poprzednią odpowiedź i opis tego, co było źle.
 */
export async function askForJson<T>(
  schema: z.ZodType<T>,
  messages: ChatMessage[],
  ask: Ask = askProvider,
  reasoning = true,
): Promise<T> {
  let conversation = messages;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const content = await ask(conversation, reasoning);
    let problem: string;
    try {
      const parsed = schema.safeParse(parseJsonObject(content));
      if (parsed.success) return parsed.data;
      problem = describeIssues(parsed.error);
    } catch {
      problem = 'the answer was not a valid JSON object';
    }
    conversation = [
      ...messages,
      { role: 'assistant', content },
      {
        role: 'user',
        content: `Your previous answer was rejected by validation: ${problem}. Return the corrected json object only.`,
      },
    ];
  }
  throw new HttpError(
    502,
    'AI_INVALID',
    'Model AI dwukrotnie zwrócił nieprawidłowe dane. Spróbuj ponownie.',
  );
}

/**
 * Tnie tekst jednej strony na części do maxChars znaków, na granicach wierszy.
 * Potrzebne tylko dla nietypowych plików z ogromną ilością tekstu na jednej stronie.
 */
function splitLongPage(page: PageText, maxChars: number): PageText[] {
  const parts: PageText[] = [];
  let rest = page.text;
  while (rest.length > maxChars) {
    const lineEnd = rest.lastIndexOf('\n', maxChars);
    const cut = lineEnd > 0 ? lineEnd : maxChars;
    parts.push({ ...page, text: rest.slice(0, cut) });
    rest = rest.slice(cut);
  }
  return [...parts, { ...page, text: rest }];
}

/**
 * Dzieli strony na fragmenty o łącznej długości do maxChars znaków.
 * Granicą fragmentu jest granica strony, więc zwykła strona nie jest cięta w połowie.
 * Wyjątek: strona dłuższa niż cały fragment jest dzielona na części o tym samym numerze.
 */
export function splitIntoChunks(pages: PageText[], maxChars: number): PageText[][] {
  const chunks: PageText[][] = [];
  let current: PageText[] = [];
  let size = 0;
  for (const page of pages.flatMap((page) => splitLongPage(page, maxChars))) {
    if (current.length > 0 && size + page.text.length > maxChars) {
      chunks.push(current);
      current = [];
      size = 0;
    }
    current.push(page);
    size += page.text.length;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

/**
 * Wykonuje zadanie dla każdego elementu listy, ale najwyżej "limit" zadań naraz.
 * Zamiast wysyłać do modelu wszystkie fragmenty jednocześnie, kilku "pracowników"
 * bierze kolejne fragmenty z listy, aż się skończą. Wyniki wracają w kolejności listy.
 */
export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  task: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** Usuwa powtórzenia z listy tekstów, nie zwracając uwagi na wielkość liter. */
function uniqueTexts(items: string[]): string[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = item.trim().toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Łączy wyniki fragmentów w jedną listę podmiotów, kwot, dat i rozbieżności.
 * Robi to kod, a nie model: scalanie list to zadanie mechaniczne, w którym model
 * mógłby coś zgubić albo dopisać.
 * Kwot i dat nie odsiewamy: fragmenty obejmują różne strony, więc ta sama kwota w dwóch
 * wpisach to dwa różne miejsca dokumentu (np. dwa etapy w tej samej cenie).
 * Dokładne powtórzenia (ten sam cytat na tej samej stronie) usuwa potem przeglądarka.
 */
export function mergeChunks(
  chunks: ChunkResponse[],
): Pick<ModelResponse, 'entities' | 'amounts' | 'dates' | 'discrepancies' | 'aiInstructionPages'> {
  return {
    entities: {
      organizations: uniqueTexts(chunks.flatMap((chunk) => chunk.entities.organizations)),
      people: uniqueTexts(chunks.flatMap((chunk) => chunk.entities.people)),
    },
    amounts: chunks.flatMap((chunk) => chunk.amounts),
    dates: chunks.flatMap((chunk) => chunk.dates),
    // Gdy żaden fragment nie dostał odpowiedzi o rozbieżnościach, lista jest "niesprawdzona".
    discrepancies: chunks.some((chunk) => chunk.discrepancies)
      ? chunks.flatMap((chunk) => chunk.discrepancies ?? [])
      : null,
    aiInstructionPages: [...new Set(chunks.flatMap((chunk) => chunk.aiInstructionPages ?? []))],
  };
}

/**
 * Wybiera rozbieżności z listy par porównanych przez model.
 * Odpadają pary niepełne (bez strony albo cytatu), pary ocenione jako zgodne ("same")
 * i pary dotyczące różnych rzeczy.
 */
export function toDiscrepancies(checks: unknown[]): ReportedDiscrepancy[] {
  return checks.flatMap((entry) => {
    const parsed = CheckSchema.safeParse(entry);
    if (!parsed.success) return [];
    const item = parsed.data;
    const kind = DISCREPANCY_KINDS.find((known) => known === item.relation);
    // Opis jest obowiązkowy w wyniku. Gdy model go pominął, zostaje nazwa porównywanej rzeczy.
    const description = item.description?.trim() || item.subject?.trim();
    const sources = [
      { page: item.firstPage, quote: item.firstQuote },
      { page: item.secondPage, quote: item.secondQuote },
    ];
    return kind && description ? [{ kind, description, sources }] : [];
  });
}

/**
 * Analizuje jeden kawałek tekstu (cały krótki dokument albo fragment długiego)
 * trzema pytaniami zadanymi równocześnie:
 *  - opis dokumentu, z namysłem (streszczenie i lista osób na tym zyskują),
 *  - kwoty i daty, bez namysłu, ale z obowiązkowym cytatem z dokumentu,
 *  - rozbieżności w treści, bez namysłu, ale z krótkim sprawdzeniem zapisanym przy każdej parze.
 * Czeka się na najdłuższą odpowiedź, a nie na sumę. Zmierzone na 12-stronicowej umowie:
 * ok. 7–10 s zamiast 25–30 s przy jednym pytaniu, bez błędnych wartości.
 */
async function analyzePart<D extends { language: string; aiInstructionPages?: number[] }>(
  pages: PageText[],
  descriptionSchema: z.ZodType<D>,
  fragment: boolean,
  ask: Ask,
) {
  // Pytanie o rozbieżności to dodatek: jego błąd albo spóźnienie nie może zepsuć analizy,
  // więc zamieniamy je na "nie sprawdzono" (null).
  const discrepancyAnswer = askForJson(ChecksSchema, buildDiscrepancyMessages(pages), ask, false)
    .then((answer) => toDiscrepancies(answer.checks))
    .catch(() => null);
  const tooLate = new Promise<null>((resolve) => setTimeout(resolve, DISCREPANCY_WAIT_MS, null));
  const [description, firstNumbers] = await Promise.all([
    askForJson(descriptionSchema, buildDescriptionMessages(pages, fragment), ask, true),
    askForJson(NumbersSchema, buildNumbersMessages(pages), ask, false),
  ]);
  // Pytanie o liczby samo ustala język dokumentu. Gdy wyszedł mu inny niż pytaniu o opis
  // (które odpowiada z namysłem), prosimy raz o przepisanie opisów kwot i dat w tym języku.
  // W zwykłym przebiegu oba języki są zgodne i to dopytanie się nie odbywa.
  const numbers =
    firstNumbers.language && firstNumbers.language !== description.language
      ? await askForJson(
          NumbersSchema,
          buildLanguageFixMessages(pages, JSON.stringify(firstNumbers), description.language),
          ask,
          false,
        )
      : firstNumbers;
  return {
    ...numbers,
    ...description,
    discrepancies: await Promise.race([discrepancyAnswer, tooLate]),
    // Tekst skierowany do AI mogło zauważyć każde z dwóch pytań: łączymy obie listy stron.
    aiInstructionPages: [
      ...new Set([
        ...(description.aiInstructionPages ?? []),
        ...(numbers.aiInstructionPages ?? []),
      ]),
    ],
  };
}

/**
 * Analizuje dokument. Krótki: jedna runda pytań o cały tekst.
 * Długi (F-08): dzielenie na fragmenty, analiza każdego osobno, scalenie list w kodzie
 * i jedno końcowe wywołanie, które pisze podsumowanie całości.
 */
export async function analyzePages(
  pages: PageText[],
  ask: Ask = askProvider,
): Promise<{ result: ModelResponse; chunks: number }> {
  const totalChars = pages.reduce((sum, page) => sum + page.text.length, 0);
  if (totalChars <= SINGLE_CALL_CHARS) {
    return { result: await analyzePart(pages, DescriptionSchema, false, ask), chunks: 1 };
  }

  const chunks = splitIntoChunks(pages, CHUNK_CHARS);
  const partial: ChunkResponse[] = await mapLimit(chunks, CHUNK_CONCURRENCY, (chunk) =>
    analyzePart(chunk, ChunkDescriptionSchema, true, ask),
  );
  // Do końcowego kroku idą tylko streszczenia fragmentów, bez długich list kwot i dat.
  const overview = await askForJson(
    OverviewSchema,
    buildOverviewMessages(
      partial.map(({ language, type, title, date, summarySentences, keyPoints, keywords }) => ({
        language,
        type,
        title,
        date,
        summarySentences,
        keyPoints,
        keywords,
      })),
    ),
    ask,
  );
  return { result: { ...overview, ...mergeChunks(partial) }, chunks: chunks.length };
}
