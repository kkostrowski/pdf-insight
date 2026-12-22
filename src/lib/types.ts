import type { OcrBlock, PageCheck, PageSource } from '../../shared/schema';

/**
 * Jeden kawałek tekstu odczytany z PDF (zwykle słowo lub kilka słów).
 * x, y to środek kawałka w skali 0–1000 liczonej od lewego górnego rogu strony,
 * czyli w tej samej skali, w której OCR podaje położenie bloków.
 */
export interface NativePiece {
  str: string;
  x: number;
  y: number;
  /** Czy po tym kawałku kończy się wiersz. */
  eol: boolean;
  /** Prostokąt kawałka [x1, y1, x2, y2] w tej samej skali. Służy do sprawdzenia, czy widać tam druk. */
  box?: [number, number, number, number];
  /** Prawda, gdy w miejscu kawałka obraz strony jest pusty: tekst jest w pliku, ale go nie widać. */
  invisible?: boolean;
}

/** Tekst jednej strony odczytany wprost z pliku PDF. */
export interface NativePage {
  page: number;
  pieces: NativePiece[];
  /**
   * Czy na narysowanej stronie cokolwiek widać. Ustawiane przy rysowaniu strony;
   * brak wartości oznacza, że strony nie rysowano, więc tego nie wiemy.
   */
  hasInk?: boolean;
}

/**
 * Odczyt OCR jednej strony: lista bloków (pusta, gdy usługa poprawnie odpowiedziała, że nic
 * nie widzi), 'incomplete' (odpowiedź ucięta), 'failed' (usługa zawiodła)
 * albo 'skipped' (strony celowo nie wysłano).
 */
export type OcrRead = OcrBlock[] | 'incomplete' | 'failed' | 'skipped';

/** Strona po połączeniu tekstu z PDF z odczytem obrazu (OCR). */
export interface MergedPage {
  page: number;
  /** Tekst, który idzie do modelu AI. */
  text: string;
  source: PageSource;
  /** Wynik porównania z odczytem obrazu; znaczenie wartości opisuje PAGE_CHECKS w schemacie. */
  check: PageCheck;
  /** Ile wierszy tekstu było w pliku, ale nie widać ich na stronie (pominięte). */
  hiddenLines: number;
  /** Opis różnicy w liczbach między tekstem a obrazem albo null, gdy są zgodne. */
  numberDiff: string | null;
}

/** Błąd z komunikatem po polsku, gotowym do pokazania użytkownikowi. */
export class AppError extends Error {
  /**
   * Czy ponowna próba z tym samym plikiem ma sens. Dla wad samego pliku (hasło, uszkodzenie,
   * za mało tekstu) nie ma, więc ekran błędu nie pokazuje wtedy przycisku "Spróbuj ponownie".
   */
  constructor(
    message: string,
    readonly retryable = false,
  ) {
    super(message);
  }
}
