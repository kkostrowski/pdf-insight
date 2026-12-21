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

/** Poniżej tej liczby znaków nie da się uczciwie napisać 3–5 zdań podsumowania. */
export const MIN_TEXT_CHARS = 200;

/** Dokument dłuższy niż ten próg jest dzielony na fragmenty (F-08). */
export const SINGLE_CALL_CHARS = 90_000;

/** Docelowy rozmiar jednego fragmentu długiego dokumentu. */
export const CHUNK_CHARS = 60_000;
