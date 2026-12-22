import type { Analysis } from '../../shared/schema';

// Zakres odczytu dokumentu w liczbach: ile stron przeczytano, ile porównano z obrazem,
// a których nie. Ekran wyniku pokazuje te liczby zamiast ogólnego "sprawdzono".

/** Zapisuje numery stron zwięźle: [1, 2, 3, 5] daje "1–3, 5". */
export function pageRanges(pages: number[]): string {
  const sorted = [...new Set(pages)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let at = 0; at < sorted.length; at++) {
    let end = at;
    while (sorted[end + 1] === sorted[end] + 1) end++;
    parts.push(end === at ? `${sorted[at]}` : `${sorted[at]}–${sorted[end]}`);
    at = end;
  }
  return parts.join(', ');
}

/** Strony dokumentu rozłożone według tego, jak skończył się ich odczyt. */
export interface ReadingScope {
  total: number;
  /** Tekst strony porównany z jej obrazem (OCR). */
  compared: number[];
  /** Strony potwierdzone jako puste: bez tekstu w pliku i bez niczego na obrazie. */
  blank: number[];
  /** Strony, których treść pochodzi wyłącznie z obrazu (skany). */
  fromImage: number[];
  /** Strony z tekstem z pliku, których nie wysłano do odczytu obrazu (limit stron). */
  textOnly: number[];
  /** Strony z tekstem z pliku, dla których odczyt obrazu zawiódł albo był niepełny. */
  troubled: number[];
  /** Strony bez żadnej odczytanej treści, których nie potwierdzono jako puste. */
  unreadable: number[];
  /** Prawda tylko wtedy, gdy każda strona została porównana z obrazem albo jest pusta. */
  complete: boolean;
}

/**
 * Liczy zakres odczytu z wyniku analizy. Nowe wyniki mają stan każdej strony (pageChecks);
 * starsze, zapisane w historii, tylko listy stron, więc dla nich bierzemy te listy.
 */
export function readingScope(analysis: Analysis): ReadingScope {
  const { meta } = analysis;
  const blank = meta.pageChecks
    .filter((entry) => entry.check === 'empty')
    .map((entry) => entry.page);
  const compared = meta.pagesCompared.filter((page) => !blank.includes(page));
  return {
    total: analysis.document.pages,
    compared,
    blank,
    fromImage: meta.pagesFromImage,
    textOnly: meta.pagesNotCompared,
    troubled: meta.pagesOcrFailed,
    unreadable: meta.pagesUnreadable,
    complete: compared.length + blank.length === analysis.document.pages,
  };
}
