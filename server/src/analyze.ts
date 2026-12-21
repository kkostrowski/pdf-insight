import type { z } from 'zod';
import { CHUNK_CHARS, SINGLE_CALL_CHARS } from '../../shared/limits';
import {
  ChunkDescriptionSchema,
  DescriptionSchema,
  NumbersSchema,
  OverviewSchema,
  type ChunkResponse,
  type ModelResponse,
  type PageText,
} from '../../shared/schema';
import { HttpError } from './http';
import { llmProvider } from './providers';
import type { ChatMessage } from './providers/types';
import { buildDescriptionMessages, buildNumbersMessages, buildOverviewMessages } from './prompt';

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
 * Dzieli strony na fragmenty o łącznej długości do maxChars znaków.
 * Granicą fragmentu jest zawsze granica strony, więc żadna strona nie jest cięta w połowie.
 */
export function splitIntoChunks(pages: PageText[], maxChars: number): PageText[][] {
  const chunks: PageText[][] = [];
  let current: PageText[] = [];
  let size = 0;
  for (const page of pages) {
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
 * Łączy wyniki fragmentów w jedną listę podmiotów, kwot i dat.
 * Robi to kod, a nie model: scalanie list to zadanie mechaniczne, w którym model
 * mógłby coś zgubić albo dopisać.
 */
export function mergeChunks(
  chunks: ChunkResponse[],
): Pick<ModelResponse, 'entities' | 'amounts' | 'dates' | 'aiInstructionPages'> {
  const amountKeys = new Set<string>();
  const dateKeys = new Set<string>();
  return {
    entities: {
      organizations: uniqueTexts(chunks.flatMap((chunk) => chunk.entities.organizations)),
      people: uniqueTexts(chunks.flatMap((chunk) => chunk.entities.people)),
    },
    // Ta sama kwota na tej samej stronie w dwóch fragmentach to powtórzenie.
    amounts: chunks
      .flatMap((chunk) => chunk.amounts)
      .filter((amount) => {
        const key = `${amount.value}|${amount.currency}|${amount.sourcePage}`;
        if (amountKeys.has(key)) return false;
        amountKeys.add(key);
        return true;
      }),
    dates: chunks
      .flatMap((chunk) => chunk.dates)
      .filter((date) => {
        const key = `${date.date}|${date.sourcePage}`;
        if (dateKeys.has(key)) return false;
        dateKeys.add(key);
        return true;
      }),
    aiInstructionPages: [...new Set(chunks.flatMap((chunk) => chunk.aiInstructionPages ?? []))],
  };
}

/**
 * Analizuje jeden kawałek tekstu (cały krótki dokument albo fragment długiego)
 * dwoma pytaniami zadanymi równocześnie:
 *  - opis dokumentu, z namysłem (streszczenie i lista osób na tym zyskują),
 *  - kwoty i daty, bez namysłu, ale z obowiązkowym cytatem z dokumentu.
 * Czeka się tylko na dłuższą z dwóch odpowiedzi. Zmierzone na 12-stronicowej umowie:
 * ok. 7 s zamiast 25–30 s przy jednym pytaniu, bez błędnych wartości.
 */
async function analyzePart<D extends { aiInstructionPages?: number[] }>(
  pages: PageText[],
  descriptionSchema: z.ZodType<D>,
  fragment: boolean,
  ask: Ask,
) {
  const [description, numbers] = await Promise.all([
    askForJson(descriptionSchema, buildDescriptionMessages(pages, fragment), ask, true),
    askForJson(NumbersSchema, buildNumbersMessages(pages), ask, false),
  ]);
  return {
    ...description,
    ...numbers,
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
  const partial: ChunkResponse[] = await Promise.all(
    chunks.map((chunk) => analyzePart(chunk, ChunkDescriptionSchema, true, ask)),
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
