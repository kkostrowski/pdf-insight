import type { z } from 'zod';
import { OCR_BATCH_CHARS, OCR_PAGES_PER_REQUEST } from '../../shared/limits';
import {
  AnalyzeResponseSchema,
  ApiErrorSchema,
  OcrResponseSchema,
  type OcrPageResult,
  type PageText,
} from '../../shared/schema';

// Klient backendu: jedyne miejsce w przeglądarce, które wysyła dane do serwera.
// Adres serwera pochodzi ze zmiennej VITE_API_URL. To publiczna wartość (sam adres),
// klucza API tu nie ma i być nie może.

const API_URL = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');

/** Najdłuższy czas oczekiwania na odpowiedź serwera. */
const REQUEST_TIMEOUT_MS = 90_000;

/** Błąd rozmowy z serwerem: kod (do decyzji w kodzie) i komunikat po polsku (dla użytkownika). */
export class ApiError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/**
 * Wysyła żądanie POST i sprawdza odpowiedź schematem.
 * Odpowiedź serwera też jest walidowana: przeglądarka nie ufa na ślepo temu, co dostała.
 */
async function post<T>(
  path: string,
  body: unknown,
  schema: z.ZodType<T>,
  signal: AbortSignal,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      // Przerywamy, gdy użytkownik zrezygnował albo serwer nie odpowiada zbyt długo.
      signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
    });
  } catch (error) {
    if (signal.aborted) throw error;
    if (error instanceof Error && error.name === 'TimeoutError') {
      throw new ApiError('TIMEOUT', 'Serwer nie odpowiedział na czas. Spróbuj ponownie.');
    }
    throw new ApiError(
      'NETWORK',
      'Nie udało się połączyć z serwerem analizy. Sprawdź połączenie z internetem i spróbuj ponownie.',
    );
  }

  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const known = ApiErrorSchema.safeParse(data);
    throw new ApiError(
      known.success ? known.data.error.code : 'HTTP',
      known.success ? known.data.error.message : `Serwer zwrócił błąd (kod ${response.status}).`,
    );
  }
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    throw new ApiError('BAD_RESPONSE', 'Serwer zwrócił dane w nieoczekiwanym formacie.');
  }
  return parsed.data;
}

/**
 * Dzieli listę na paczki, których łączny rozmiar nie przekracza "maxSize", a liczba
 * elementów "maxCount". Element większy niż cały limit dostaje własną paczkę.
 */
export function batchBySize<T>(
  items: T[],
  sizeOf: (item: T) => number,
  maxSize: number,
  maxCount = Infinity,
): T[][] {
  const batches: T[][] = [];
  let size = 0;
  for (const item of items) {
    const last = batches[batches.length - 1];
    if (!last || size + sizeOf(item) > maxSize || last.length >= maxCount) {
      batches.push([]);
      size = 0;
    }
    batches[batches.length - 1].push(item);
    size += sizeOf(item);
  }
  return batches;
}

/**
 * Wysyła obrazy stron do rozpoznania (OCR), w paczkach o ograniczonym rozmiarze i liczbie
 * stron, żeby żadne żądanie nie przekroczyło limitu serwera. Zwraca wyniki stron z paczek,
 * które się powiodły. Strony z nieudanej paczki po prostu nie mają wyniku, a wywołujący
 * oznacza je jako nieporównane z obrazem. Rezygnację użytkownika i przekroczony limit
 * żądań przekazujemy dalej jako błąd.
 */
export async function postOcr(
  pages: Array<{ page: number; image: string }>,
  signal: AbortSignal,
): Promise<OcrPageResult[]> {
  const batches = batchBySize(
    pages,
    (page) => page.image.length,
    OCR_BATCH_CHARS,
    OCR_PAGES_PER_REQUEST,
  );
  const outcomes = await Promise.allSettled(
    batches.map((batch) => post('/ocr', { pages: batch }, OcrResponseSchema, signal)),
  );
  signal.throwIfAborted();
  const results: OcrPageResult[] = [];
  for (const outcome of outcomes) {
    if (outcome.status === 'fulfilled') results.push(...outcome.value.pages);
    else if (outcome.reason instanceof ApiError && outcome.reason.code === 'RATE_LIMITED') {
      throw outcome.reason;
    }
  }
  return results;
}

/** Wysyła tekst stron do analizy AI. Zwraca sprawdzony wynik modelu i nazwę modelu. */
export function postAnalyze(pages: PageText[], signal: AbortSignal) {
  return post('/analyze', { pages }, AnalyzeResponseSchema, signal);
}
