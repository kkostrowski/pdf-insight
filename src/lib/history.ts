import { z } from 'zod';
import { AnalysisSchema, type Analysis } from '../../shared/schema';

// Historia analiz (F-09) zapisana w przeglądarce użytkownika (localStorage).
// Nic nie trafia na serwer. Zapisujemy sam wynik, nigdy plik PDF.

const STORAGE_KEY = 'pdf-insight:history:v1';
const MAX_ITEMS = 10;

/**
 * Odczytuje historię. Dane z localStorage też są niezaufane (ktoś mógł je zmienić ręcznie
 * albo pochodzą ze starej wersji aplikacji), więc każdy wpis przechodzi walidację schematem.
 * Wpisy, które jej nie przejdą, są pomijane.
 */
export function loadHistory(): Analysis[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    const list = z.array(z.unknown()).safeParse(raw);
    if (!list.success) return [];
    return list.data.flatMap((item) => {
      const parsed = AnalysisSchema.safeParse(item);
      return parsed.success ? [parsed.data] : [];
    });
  } catch {
    return [];
  }
}

/**
 * Dopisuje wynik na początek historii i zostawia najwyżej 10 ostatnich.
 * Błąd zapisu (pełna pamięć, tryb prywatny) nie może zablokować pokazania wyniku,
 * dlatego jest po cichu ignorowany.
 */
export function saveToHistory(analysis: Analysis): Analysis[] {
  const next = [analysis, ...loadHistory()].slice(0, MAX_ITEMS);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // historia jest dodatkiem: wynik i tak zostanie pokazany
  }
  return next;
}

/** Usuwa całą historię z przeglądarki. */
export function clearHistory(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // nic do zrobienia
  }
}
