import type { PageSource } from '../../shared/schema';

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
}

/** Tekst jednej strony odczytany wprost z pliku PDF. */
export interface NativePage {
  page: number;
  pieces: NativePiece[];
}

/** Strona po połączeniu tekstu z PDF z odczytem obrazu (OCR). */
export interface MergedPage {
  page: number;
  /** Tekst, który idzie do modelu AI. */
  text: string;
  source: PageSource;
  /** Czy stronę udało się porównać z obrazem. */
  compared: boolean;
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
