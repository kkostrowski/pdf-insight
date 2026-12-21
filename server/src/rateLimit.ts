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
 * Dolicza jedno żądanie do licznika o podanej nazwie.
 * Zwraca null, gdy limit nie jest przekroczony, albo liczbę sekund do wyzerowania licznika.
 */
function hit(key: string, limit: number, windowMs: number, now: number): number | null {
  const counter = counters.get(key);
  if (!counter || counter.resetAt <= now) {
    counters.set(key, { count: 1, resetAt: now + windowMs });
    return null;
  }
  if (counter.count >= limit) return Math.ceil((counter.resetAt - now) / 1000);
  counter.count += 1;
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
 * Sprawdza limity dla adresu IP i ścieżki: na minutę, na dobę oraz łączny dobowy dla wszystkich.
 * Zwraca null (wolno) albo liczbę sekund, po których można spróbować ponownie.
 */
export function checkRateLimit(ip: string, route: string, now: number = Date.now()): number | null {
  cleanup(now);
  return (
    hit(`min:${route}:${ip}`, config.perMinute, MINUTE, now) ??
    hit(`day:${route}:${ip}`, config.perDay, DAY, now) ??
    hit(`all:${route}`, config.globalPerDay, DAY, now)
  );
}

/** Zeruje wszystkie liczniki. Używane tylko w testach. */
export function resetRateLimits(): void {
  counters.clear();
}
