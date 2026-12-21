import type { OcrBlock } from '../../shared/schema';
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

/**
 * Rozpoznaje jedną stronę, w razie niepowodzenia ponawia (łącznie do 3 prób).
 * Zmierzone: usługa w kilku procentach wywołań zwraca pustą stronę z kodem sukcesu.
 * Pusty wynik traktujemy więc jak błąd i od razu próbujemy ponownie. Po prawdziwym błędzie
 * (przeciążenie, sieć) czekamy chwilę, coraz dłużej, żeby nie dobijać usługi.
 *
 * Granice: wszystkie próby jednej strony mają wspólny budżet czasu, błędu trwałego
 * (np. zły klucz) nie ponawiamy, a "signal" kończy pracę, gdy klient zrezygnował.
 *
 * Wynik: ok = usługa odpowiedziała. Puste "blocks" przy ok oznacza, że OCR patrzył
 * i nic nie zobaczył (pusta strona); ok = false oznacza awarię usługi.
 * "attempts" trafia do dziennika serwera: widać, jak często potrzebne są ponowienia.
 */
export async function ocrPage(
  imageBase64: string,
  signal: AbortSignal,
): Promise<{ ok: boolean; blocks: OcrBlock[]; attempts: number }> {
  const jpeg = new Uint8Array(Buffer.from(imageBase64, 'base64'));
  return withSlot(async () => {
    const deadline = Date.now() + config.ocrBudgetMs;
    let answered = false;
    let attempt = 0;
    while (attempt < OCR_ATTEMPTS && !signal.aborted && deadline - Date.now() > 1000) {
      attempt += 1;
      const timeLeft = Math.min(config.ocrTimeoutMs, deadline - Date.now());
      try {
        const blocks = await ocrProvider.recognize(
          jpeg,
          AbortSignal.any([signal, AbortSignal.timeout(timeLeft)]),
        );
        if (blocks.length > 0) return { ok: true, blocks, attempts: attempt };
        answered = true;
      } catch (error) {
        if (error instanceof ProviderError && error.permanent) break;
        if (attempt < OCR_ATTEMPTS) await sleep(500 * attempt);
      }
    }
    return { ok: answered, blocks: [], attempts: attempt };
  });
}
