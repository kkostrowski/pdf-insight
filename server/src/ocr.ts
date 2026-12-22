import type { OcrBlock, OcrStatus } from '../../shared/schema';
import { config } from './config';
import { ocrProvider } from './providers';
import { ProviderError } from './providers/types';

// Rozpoznawanie obrazu strony (OCR): kolejka i ponowienia.
// Ten plik nie wie, kto jest dostawcą OCR. Samo wywołanie usługi siedzi w adapterze
// (folder providers), a tutaj jest to, co potrzebne przy każdym dostawcy.

// ── Kolejka: najwyżej kilkanaście stron naraz ────────────────────────────────
let active = 0;
const waiting: Array<() => void> = [];

/**
 * Uruchamia zadanie, gdy jest wolne miejsce. Dostawcy ograniczają liczbę równoległych
 * rozpoznań na konto, więc nadwyżka czeka w kolejce zamiast kończyć się błędem.
 */
async function withSlot<T>(task: () => Promise<T>): Promise<T> {
  if (active >= config.ocrConcurrency) {
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  active += 1;
  try {
    return await task();
  } finally {
    active -= 1;
    waiting.shift()?.();
  }
}

/** Czeka podaną liczbę milisekund. */
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Ile razy próbujemy rozpoznać jedną stronę, zanim uznamy ją za nieodczytaną. */
const OCR_ATTEMPTS = 3;

/** Jak skończyło się rozpoznawanie strony po wszystkich próbach. */
export interface OcrPageRead {
  /**
   * read: jest treść. empty: usługa poprawnie odpowiedziała, że nic nie widzi.
   * incomplete: odpowiedź była ucięta. failed: błąd usługi albo brak odpowiedzi.
   */
  status: OcrStatus;
  blocks: OcrBlock[];
  /** Liczba prób; trafia do dziennika serwera, żeby było widać, jak często trzeba ponawiać. */
  attempts: number;
}

/**
 * Rozpoznaje jedną stronę, w razie niepowodzenia ponawia (łącznie do 3 prób).
 * Zmierzone: usługa w kilku procentach wywołań zwraca pustą stronę z kodem sukcesu.
 * Każdy wynik bez treści traktujemy więc jak powód do ponowienia. Po prawdziwym błędzie
 * (przeciążenie, sieć) czekamy chwilę, coraz dłużej, żeby nie dobijać usługi.
 *
 * Granice: wszystkie próby jednej strony mają wspólny budżet czasu, błędu trwałego
 * (np. zły klucz) nie ponawiamy, a "signal" kończy pracę, gdy klient zrezygnował.
 *
 * Gdy żadna próba nie dała treści, wynik mówi dlaczego. Ucięta odpowiedź ma pierwszeństwo
 * (na stronie na pewno coś jest), potem "pusto" (usługa choć raz poprawnie odpowiedziała,
 * że nic nie widzi), na końcu awaria. Samo "pusto" nie dowodzi pustej strony: przeglądarka
 * sprawdza jeszcze na pikselach, czy obraz rzeczywiście jest pusty.
 */
export async function ocrPage(imageBase64: string, signal: AbortSignal): Promise<OcrPageRead> {
  const jpeg = new Uint8Array(Buffer.from(imageBase64, 'base64'));
  return withSlot(async () => {
    const deadline = Date.now() + config.ocrBudgetMs;
    const seen = new Set<OcrStatus>();
    let attempt = 0;
    while (attempt < OCR_ATTEMPTS && !signal.aborted && deadline - Date.now() > 1000) {
      attempt += 1;
      const timeLeft = Math.min(config.ocrTimeoutMs, deadline - Date.now());
      try {
        const outcome = await ocrProvider.recognize(
          jpeg,
          AbortSignal.any([signal, AbortSignal.timeout(timeLeft)]),
        );
        if (outcome.status === 'read') {
          return { status: 'read', blocks: outcome.blocks, attempts: attempt };
        }
        seen.add(outcome.status);
      } catch (error) {
        if (error instanceof ProviderError && error.permanent) break;
        if (attempt < OCR_ATTEMPTS) await sleep(500 * attempt);
      }
    }
    const status = seen.has('incomplete') ? 'incomplete' : seen.has('empty') ? 'empty' : 'failed';
    return { status, blocks: [], attempts: attempt };
  });
}
