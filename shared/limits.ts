// Wspólne limity dla przeglądarki i serwera.
// Są w jednym pliku, żeby obie strony pilnowały dokładnie tych samych granic.

/** Największy dozwolony plik PDF: 10 MB (wymóg briefu). */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

/** Najwięcej stron w jednym dokumencie. */
export const MAX_PAGES = 300;

// Każda strona dokumentu jest rysowana i idzie do odczytu obrazu (OCR): nie ma osobnego
// limitu stron "do OCR". Zostają cztery niezależne granice, każdą można zmienić osobno:
//  - ile stron może mieć dokument (MAX_PAGES, wyżej),
//  - ile stron mieści jedna paczka, czyli jedno żądanie do serwera (OCR_PAGES_PER_REQUEST,
//    a po stronie serwera górna granica OCR_REQUEST_MAX_PAGES),
//  - ile danych mieści jedno żądanie (OCR_BATCH_CHARS, niżej),
//  - ile wywołań usługi OCR serwer prowadzi naraz (ustawienie serwera ocrConcurrency).

/**
 * Ile stron przeglądarka wkłada do jednej paczki. Zmierzone na 60 i 73 stronach: paczki
 * po 15 stron wracały najpewniej (0–1 strona do ponowienia), przy 10 i 20 braków bywało
 * więcej. To punkt startowy do dalszych pomiarów, nie ostateczna wartość.
 */
export const OCR_PAGES_PER_REQUEST = 15;

/**
 * Najwięcej stron, jakie serwer przyjmie w jednym żądaniu; dłuższą listę odrzuca. Jest
 * wyższy niż rozmiar paczki z dwóch powodów: otwarta wcześniej, starsza wersja strony
 * wysyła do 20 stron naraz, a porównanie paczek 15 i 20 wymaga wtedy zmiany jednej stałej.
 */
export const OCR_REQUEST_MAX_PAGES = 20;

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

/**
 * Najdłuższy tekst, o który pytamy model w całości (opis, rozbieżności, terminy). To budżet
 * kontekstu modelu wyrażony w znakach: polski tekst to mniej więcej 3 znaki na token, więc
 * limit odpowiada ok. 67 tys. tokenów wejścia. Zmierzone na dokumentach 112 tys. znaków
 * (60 stron) i 183 tys. znaków (73 strony): przy niższym progu ten drugi szedł fragmentami
 * (17 pytań do modelu), przy tym idzie siedmioma i kontrola obejmuje cały tekst. Między
 * 183 a 200 tys. znaków to nadal założenie, nie wynik pomiaru.
 * Dłuższy dokument jest analizowany fragmentami, a wynik mówi wprost, że kontrola spójności
 * objęła tylko wnętrze fragmentów. Tekstu nigdy nie ucinamy.
 */
export const GLOBAL_CONTEXT_CHARS = 200_000;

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
