import type { Analysis } from '../../shared/schema';
import { plural } from './format';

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
  /** Strony z tekstem z pliku, których nie wysłano do odczytu obrazu (starsze wyniki z historii). */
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

/**
 * Krótki opis tego, czego kontrola rozbieżności NIE objęła. Pokazywany tuż przy liczniku
 * rozbieżności, żeby pusta albo krótka lista nie wyglądała na pełne sprawdzenie.
 * Zwraca null, gdy oba pytania kontrolne dostały cały tekst i żadna strona z treścią nie
 * została poza analizą. To osobna sprawa niż porównanie stron z obrazem (readingScope):
 * strona może być porównana z obrazem, a i tak leżeć w fragmencie sprawdzanym osobno.
 */
export function checkScopeNote(analysis: Analysis): string | null {
  const check = analysis.meta.consistencyCheck;
  const parts: string[] = [];
  if (check?.status === 'partial') {
    parts.push(
      check.parts > 1
        ? `dokument sprawdzano osobno w ${check.parts} fragmentach, więc zapisy z różnych fragmentów nie zostały ze sobą porównane`
        : 'odpowiedź przyszła tylko na jedno z dwóch pytań kontrolnych',
    );
  }
  // Kontrola może mieć status "zakończona", a mimo to nie objąć części par: status mówi
  // tylko, że model odpowiedział na oba pytania. Pary bez obu cytatów nie da się sprawdzić.
  if (check && check.pairsIncomplete > 0) {
    const listed = check.pairsCompared + check.pairsIncomplete;
    parts.push(
      `model wypisał do porównania ${plural(listed, 'parę', 'pary', 'par')} zapisów, ale ${plural(check.pairsIncomplete, 'para nie miała', 'pary nie miały', 'par nie miało')} obu cytatów i nie dało się ${check.pairsIncomplete === 1 ? 'jej' : 'ich'} sprawdzić`,
    );
  }
  const unreadable = analysis.meta.pagesUnreadable;
  if (unreadable.length > 0) {
    parts.push(
      `poza kontrolą ${unreadable.length === 1 ? 'została strona' : 'zostały strony'} ${pageRanges(unreadable)}, bo nie udało się odczytać ich treści`,
    );
  }
  if (parts.length === 0) return null;
  const text = parts.join('; ');
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}
