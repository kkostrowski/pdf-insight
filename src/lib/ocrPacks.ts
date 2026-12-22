import { OCR_BATCH_CHARS, OCR_PAGES_PER_REQUEST } from '../../shared/limits';
import type { OcrResponse } from '../../shared/schema';
import { ApiError } from '../api/client';
import { toOcrRead } from './merge';
import type { OcrRead } from './types';

// Wysyłanie obrazów stron do OCR w paczkach, w trakcie rysowania kolejnych stron.
// Każda strona dokumentu trafia do dokładnie jednej paczki. Pełna paczka wychodzi od razu,
// więc serwer czyta pierwsze strony, zanim przeglądarka narysuje ostatnie, a w pamięci
// nie leżą naraz obrazy całego dokumentu.

/** Obraz jednej strony: numer strony w dokumencie i JPEG zakodowany w base64. */
export interface PageImage {
  page: number;
  image: string;
}

/** Pomiar odczytu obrazu wszystkich paczek, w milisekundach. Bez treści dokumentu. */
export interface OcrPacksTiming {
  /** Od wysłania pierwszej paczki do odebrania ostatniej odpowiedzi. */
  total: number;
  /** Najdłuższe czekanie paczki na wolne miejsce w kolejce serwera. */
  queue: number;
  /** Najdłuższa rozmowa serwera z usługą OCR dla jednej paczki (paczka i ponowienia braków). */
  service: number;
  /** Czy serwer przysłał swój pomiar (kolejka i usługa). Starsza wersja serwera go nie ma. */
  measured: boolean;
}

/**
 * Tworzy "nadawcę paczek". Strony dodaje się po kolei metodą add; gdy paczka osiągnie limit
 * stron albo rozmiaru, od razu wychodzi do serwera (funkcja "post"). Metoda finish wysyła
 * resztę, czeka na wszystkie odpowiedzi i oddaje odczyt każdej dodanej strony.
 *
 * Zasady bezpieczeństwa wyniku:
 *  - strona wysłana, dla której nie przyszła poprawna odpowiedź, ma odczyt 'failed'
 *    (nigdy "pusta strona"),
 *  - z odpowiedzi przyjmujemy tylko numery stron, które były w tej paczce, i tylko wtedy,
 *    gdy numer występuje w odpowiedzi raz. Wynik pod obcym albo powtórzonym numerem odrzucamy,
 *  - awaria jednej paczki nie przerywa analizy; przerywa ją tylko rezygnacja użytkownika
 *    albo wyczerpany limit żądań (wtedy dalsze paczki nie mają sensu).
 */
export function createOcrPacks(
  post: (pages: PageImage[]) => Promise<OcrResponse>,
  signal: AbortSignal,
  maxPages = OCR_PAGES_PER_REQUEST,
  maxChars = OCR_BATCH_CHARS,
) {
  const reads = new Map<number, OcrRead>();
  const pending: Array<Promise<void>> = [];
  const timing: OcrPacksTiming = { total: 0, queue: 0, service: 0, measured: false };
  let pack: PageImage[] = [];
  let chars = 0;
  let fatal: unknown = null;
  let firstSent: number | null = null;

  /** Wysyła zebraną paczkę i od razu zaczyna nową. */
  const flush = () => {
    if (pack.length === 0) return;
    const batch = pack;
    pack = [];
    chars = 0;
    const sent = performance.now();
    firstSent ??= sent;
    for (const { page } of batch) reads.set(page, 'failed');
    pending.push(
      post(batch)
        .then(
          (answer) => {
            const expected = new Set(batch.map(({ page }) => page));
            const times = new Map<number, number>();
            for (const { page } of answer.pages) times.set(page, (times.get(page) ?? 0) + 1);
            for (const result of answer.pages) {
              if (expected.has(result.page) && times.get(result.page) === 1) {
                reads.set(result.page, toOcrRead(result));
              }
            }
            if (answer.timing) {
              timing.measured = true;
              timing.queue = Math.max(timing.queue, answer.timing.queueMs);
              timing.service = Math.max(
                timing.service,
                answer.timing.packMs + answer.timing.singleMs,
              );
            }
          },
          (error: unknown) => {
            const limited = error instanceof ApiError && error.code === 'RATE_LIMITED';
            if (signal.aborted || limited) fatal ??= error;
          },
        )
        .finally(() => {
          timing.total = Math.max(timing.total, performance.now() - (firstSent ?? sent));
        }),
    );
  };

  return {
    /** Dodaje narysowaną stronę. Zgłasza błąd, gdy wcześniejsza paczka trafiła na limit żądań. */
    add(item: PageImage): void {
      if (fatal) throw fatal;
      if (pack.length > 0 && chars + item.image.length > maxChars) flush();
      pack.push(item);
      chars += item.image.length;
      if (pack.length >= maxPages) flush();
    },
    /** Wysyła ostatnią, niepełną paczkę i czeka na odpowiedzi wszystkich paczek. */
    async finish(): Promise<{ reads: Map<number, OcrRead>; timing: OcrPacksTiming }> {
      flush();
      await Promise.all(pending);
      if (fatal) throw fatal;
      signal.throwIfAborted();
      return { reads, timing };
    },
  };
}
