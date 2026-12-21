// Wspólne limity dla przeglądarki i serwera.
// Są w jednym pliku, żeby obie strony pilnowały dokładnie tych samych granic.

/** Największy dozwolony plik PDF: 10 MB (wymóg briefu). */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

/** Najwięcej stron w jednym dokumencie. */
export const MAX_PAGES = 300;

/** Najwięcej stron wysyłanych do rozpoznawania obrazu (OCR) w jednej analizie. */
export const MAX_OCR_PAGES = 20;

/** Najwięcej znaków tekstu w jednej analizie. Powyżej zwracamy błąd zamiast po cichu ucinać. */
export const MAX_TEXT_CHARS = 600_000;

/**
 * Najmniej słów, z których da się uczciwie napisać 3–5 zdań podsumowania.
 * Krótka faktura (wystawca, numer, kwota, termin) ma ich ponad dwadzieścia; jedno zdanie nie.
 */
export const MIN_WORDS = 10;

/**
 * Czy w tekście jest dość treści do analizy. Liczymy słowa (co najmniej dwie litery lub cyfry),
 * a nie znaki: długi ciąg kresek czy kropek to nie treść. Tę samą regułę stosuje przeglądarka
 * przed wysłaniem i serwer po odebraniu.
 */
export function hasEnoughContent(text: string): boolean {
  return (text.match(/[\p{L}\p{N}]{2,}/gu) ?? []).length >= MIN_WORDS;
}

/** Dokument dłuższy niż ten próg jest dzielony na fragmenty (F-08). */
export const SINGLE_CALL_CHARS = 90_000;

/** Docelowy rozmiar jednego fragmentu długiego dokumentu. */
export const CHUNK_CHARS = 60_000;

/**
 * Największa łączna wielkość obrazów stron w jednym żądaniu OCR (znaki base64).
 * Strony bogate w grafikę dają duże obrazy; większą liczbę dzielimy na kilka żądań,
 * żeby żadne nie przekroczyło limitu rozmiaru po stronie serwera.
 */
export const OCR_BATCH_CHARS = 6_000_000;

/** Najwięcej kwot i dat, o które prosimy model. Gdy lista sięga limitu, mówimy o tym w wyniku. */
export const MAX_AMOUNTS = 35;
export const MAX_DATES = 30;
