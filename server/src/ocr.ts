import type { OcrBlock, OcrStatus } from '../../shared/schema';
import { config } from './config';
import { readJpegInfo } from './pdfPack';
import { ocrProvider } from './providers';
import { ProviderError } from './providers/types';

// Rozpoznawanie obrazów stron (OCR): kolejka, paczki i ponowienia.
// Ten plik nie wie, kto jest dostawcą OCR. Samo wywołanie usługi siedzi w adapterze
// (folder providers), a tutaj jest to, co potrzebne przy każdym dostawcy.

/** Pomiar jednego żądania: ile czekało w kolejce i ile trwały rozmowy z usługą. Bez treści. */
export interface OcrTiming {
  /** Najdłuższe czekanie na wolne miejsce w kolejce. */
  queueMs: number;
  /** Czas wywołania z całą paczką stron (0, gdy strona była jedna). */
  packMs: number;
  /** Czas odczytów pojedynczych stron: jedynej strony żądania albo braków po paczce. */
  singleMs: number;
  /** Ile stron trzeba było czytać pojedynczo po paczce. */
  retried: number;
}

// ── Kolejka: najwyżej kilkanaście wywołań usługi naraz ───────────────────────
let active = 0;
const waiting: Array<() => void> = [];

/**
 * Uruchamia zadanie, gdy jest wolne miejsce. Dostawcy ograniczają liczbę równoległych
 * rozpoznań na konto, więc nadwyżka czeka w kolejce zamiast kończyć się błędem.
 * Czas czekania dopisuje do pomiaru żądania.
 */
async function withSlot<T>(timing: OcrTiming, task: () => Promise<T>): Promise<T> {
  const asked = Date.now();
  if (active >= config.ocrConcurrency) {
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  active += 1;
  timing.queueMs = Math.max(timing.queueMs, Date.now() - asked);
  try {
    return await task();
  } finally {
    active -= 1;
    waiting.shift()?.();
  }
}

/** Czeka podaną liczbę milisekund. */
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Ile razy próbujemy rozpoznać stronę wysłaną pojedynczo, zanim uznamy ją za nieodczytaną. */
const OCR_ATTEMPTS = 3;

/** Ile pojedynczych prób dostaje strona, której nie oddała paczka (paczka była pierwszą próbą). */
const RETRY_ATTEMPTS = 2;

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

/** Zamienia obraz z base64 na bajty. Zwraca null, gdy to nie jest obsługiwany JPEG. */
function decodeJpeg(imageBase64: string): Uint8Array<ArrayBuffer> | null {
  const bytes = new Uint8Array(Buffer.from(imageBase64, 'base64'));
  return readJpegInfo(bytes) ? bytes : null;
}

/**
 * Czyta jedną stronę wysłaną jako pojedynczy obraz, w razie niepowodzenia ponawia.
 * Zmierzone: usługa w kilku procentach wywołań zwraca pustą stronę z kodem sukcesu.
 * Każdy wynik bez treści traktujemy więc jak powód do ponowienia. Po prawdziwym błędzie
 * (przeciążenie, sieć) czekamy chwilę, coraz dłużej, żeby nie dobijać usługi.
 *
 * Granice: wszystkie próby mają wspólny budżet czasu (i nie wychodzą poza "deadline" całego
 * żądania), błędu trwałego (np. zły klucz) nie ponawiamy, a "signal" kończy pracę, gdy
 * klient zrezygnował.
 *
 * "seen" to wyniki bez treści z wcześniejszych prób (np. z paczki). Gdy żadna próba nie dała
 * treści, wynik mówi dlaczego. Ucięta odpowiedź ma pierwszeństwo (na stronie na pewno coś
 * jest), potem "pusto" (usługa choć raz poprawnie odpowiedziała, że nic nie widzi), na końcu
 * awaria. Samo "pusto" nie dowodzi pustej strony: przeglądarka sprawdza jeszcze na
 * pikselach, czy obraz rzeczywiście jest pusty.
 */
async function readSingle(
  jpeg: Uint8Array<ArrayBuffer>,
  signal: AbortSignal,
  timing: OcrTiming,
  options: { attempts: number; before: number; seen: Set<OcrStatus>; deadline: number },
): Promise<OcrPageRead> {
  const { seen } = options;
  return withSlot(timing, async () => {
    const deadline = Math.min(options.deadline, Date.now() + config.ocrBudgetMs);
    let attempt = 0;
    while (attempt < options.attempts && !signal.aborted && deadline - Date.now() > 1000) {
      attempt += 1;
      const timeLeft = Math.min(config.ocrTimeoutMs, deadline - Date.now());
      try {
        const outcomes = await ocrProvider.recognize(
          [jpeg],
          AbortSignal.any([signal, AbortSignal.timeout(timeLeft)]),
        );
        const outcome = outcomes.length === 1 ? outcomes[0] : null;
        if (outcome?.status === 'read') {
          return { status: 'read', blocks: outcome.blocks, attempts: options.before + attempt };
        }
        seen.add(outcome?.status ?? 'failed');
      } catch (error) {
        if (error instanceof ProviderError && error.permanent) break;
        if (attempt < options.attempts) await sleep(500 * attempt);
      }
    }
    const status = seen.has('incomplete') ? 'incomplete' : seen.has('empty') ? 'empty' : 'failed';
    return { status, blocks: [], attempts: options.before + attempt };
  });
}

/**
 * Rozpoznaje strony jednego żądania i zwraca wynik każdej z nich, w kolejności podania.
 *
 * 1. Obraz, który nie jest plikiem JPEG, nie jest nigdzie wysyłany: od razu "failed".
 * 2. Kilka stron idzie do usługi jednym wywołaniem (paczka). Zmierzone: 15 stron w paczce
 *    wraca po 5–7 s, czyli tyle, ile kilka pojedynczych stron.
 * 3. Usługa czasem pomija stronę w paczce albo oddaje ją pustą. Każdą stronę bez treści
 *    czytamy ponownie pojedynczym obrazem (zmierzone: wszystkie takie braki wróciły z treścią
 *    po jednym ponowieniu). Ponawiamy tylko braki, nie całą paczkę.
 * 4. Gdy odpowiedzi paczki nie da się jednoznacznie przypisać do stron, adapter odrzuca ją
 *    w całości i wszystkie jej strony idą pojedynczo: wolniej, ale bez ryzyka pomylenia stron.
 *
 * Jedna strona od razu idzie drogą pojedynczą. Całe żądanie ma wspólny budżet czasu;
 * strona, na którą go zabrakło, dostaje uczciwe "failed", a nie pusty wynik.
 */
export async function ocrPages(
  images: string[],
  signal: AbortSignal,
): Promise<{ pages: OcrPageRead[]; timing: OcrTiming }> {
  const timing: OcrTiming = { queueMs: 0, packMs: 0, singleMs: 0, retried: 0 };
  const deadline = Date.now() + config.ocrRequestBudgetMs;
  const pages: OcrPageRead[] = images.map(() => ({ status: 'failed', blocks: [], attempts: 0 }));
  const seen = images.map(() => new Set<OcrStatus>());
  const valid = images.flatMap((image, index) => {
    const jpeg = decodeJpeg(image);
    return jpeg ? [{ jpeg, index }] : [];
  });

  const packed = valid.length > 1;
  if (packed && !signal.aborted) {
    try {
      await withSlot(timing, async () => {
        const started = Date.now();
        try {
          const outcomes = await ocrProvider.recognize(
            valid.map(({ jpeg }) => jpeg),
            AbortSignal.any([signal, AbortSignal.timeout(config.ocrPackTimeoutMs)]),
          );
          // Adapter ma oddać dokładnie tyle wyników, ile dostał stron. Inaczej nie ufamy żadnemu.
          if (outcomes.length !== valid.length) return;
          outcomes.forEach((outcome, position) => {
            const { index } = valid[position];
            if (outcome.status === 'read') {
              pages[index] = { status: 'read', blocks: outcome.blocks, attempts: 1 };
            } else {
              seen[index].add(outcome.status);
            }
          });
        } finally {
          timing.packMs = Date.now() - started;
        }
      });
    } catch {
      // Paczka nie doszła albo usługa odpowiedziała błędem: strony pójdą pojedynczo.
    }
  }

  const missing = valid.filter(({ index }) => pages[index].status !== 'read');
  if (missing.length > 0 && !signal.aborted) {
    const started = Date.now();
    timing.retried = packed ? missing.length : 0;
    await Promise.all(
      missing.map(async ({ jpeg, index }) => {
        pages[index] = await readSingle(jpeg, signal, timing, {
          attempts: packed ? RETRY_ATTEMPTS : OCR_ATTEMPTS,
          before: packed ? 1 : 0,
          seen: seen[index],
          deadline,
        });
      }),
    );
    timing.singleMs = Date.now() - started;
  }
  return { pages, timing };
}
