import type { z } from 'zod';
import {
  AnalyzeResponseSchema,
  ApiErrorSchema,
  OcrResponseSchema,
  type OcrResponse,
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
 * Wysyła jedną paczkę obrazów stron do rozpoznania (OCR). Zwraca wynik każdej strony
 * i pomiar czasu z serwera. Podziałem dokumentu na paczki zajmuje się lib/ocrPacks.
 */
export function postOcrPack(
  pages: Array<{ page: number; image: string }>,
  signal: AbortSignal,
): Promise<OcrResponse> {
  return post('/ocr', { pages }, OcrResponseSchema, signal);
}

/** Wysyła tekst stron do analizy AI. Zwraca sprawdzony wynik modelu i nazwę modelu. */
export function postAnalyze(pages: PageText[], signal: AbortSignal) {
  return post('/analyze', { pages }, AnalyzeResponseSchema, signal);
}
