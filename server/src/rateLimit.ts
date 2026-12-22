import { config } from './config';

// Limit żądań trzymany w pamięci procesu. Każdy licznik to para: ile żądań i kiedy się zeruje.
// To wystarcza dla jednego małego serwera; po restarcie liczniki startują od zera.

interface Counter {
  count: number;
  resetAt: number;
}

const counters = new Map<string, Counter>();
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/**
 * Dolicza "cost" jednostek (zwykle jedno żądanie) do licznika o podanej nazwie.
 * Zwraca null, gdy limit nie jest przekroczony, albo liczbę sekund do wyzerowania licznika.
 * Żądanie, które by limit przekroczyło, nie jest doliczane.
 */
function hit(key: string, limit: number, windowMs: number, now: number, cost = 1): number | null {
  const counter = counters.get(key);
  if (!counter || counter.resetAt <= now) {
    if (cost > limit) return Math.ceil(windowMs / 1000);
    counters.set(key, { count: cost, resetAt: now + windowMs });
    return null;
  }
  if (counter.count + cost > limit) return Math.ceil((counter.resetAt - now) / 1000);
  counter.count += cost;
  return null;
}

/** Usuwa wygasłe liczniki, żeby mapa nie rosła bez końca. */
function cleanup(now: number): void {
  if (counters.size < 5000) return;
  for (const [key, counter] of counters) {
    if (counter.resetAt <= now) counters.delete(key);
  }
}

/**
 * Sprawdza limit żądań dla adresu IP i ścieżki, zanim serwer przeczyta treść żądania.
 * Analizy (/analyze): na minutę, na dobę i łącznie na dobę dla wszystkich.
 * Odczyt obrazu (/ocr): tylko żądania na minutę; dobowy budżet liczy osobno checkOcrPages,
 * bo zależy od liczby stron, a tę znamy dopiero po przeczytaniu żądania.
 * Zwraca null (wolno) albo liczbę sekund, po których można spróbować ponownie.
 */
export function checkRateLimit(ip: string, route: string, now: number = Date.now()): number | null {
  cleanup(now);
  if (route === '/ocr') return hit(`min:${route}:${ip}`, config.ocrRequestsPerMinute, MINUTE, now);
  return (
    hit(`min:${route}:${ip}`, config.perMinute, MINUTE, now) ??
    hit(`day:${route}:${ip}`, config.perDay, DAY, now) ??
    hit(`all:${route}`, config.globalPerDay, DAY, now)
  );
}

/**
 * Dolicza strony wysłane do OCR do dobowego budżetu adresu IP i do budżetu wspólnego.
 * Liczbę stron serwer bierze z faktycznej zawartości żądania, nie z deklaracji przeglądarki.
 * Zwraca null (wolno) albo liczbę sekund do odnowienia budżetu.
 */
export function checkOcrPages(ip: string, pages: number, now: number = Date.now()): number | null {
  return (
    hit(`pages:${ip}`, config.ocrPagesPerDay, DAY, now, pages) ??
    hit('pages:all', config.ocrPagesGlobalPerDay, DAY, now, pages)
  );
}

/** Zeruje wszystkie liczniki. Używane tylko w testach. */
export function resetRateLimits(): void {
  counters.clear();
}
