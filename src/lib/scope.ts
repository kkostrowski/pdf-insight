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

type Check = NonNullable<Analysis['meta']['consistencyCheck']>;

/**
 * Czy warto zaproponować ponowienie analizy z powodu kontroli rozbieżności: model nie zdążył,
 * nie odpowiedział albo odpowiedział tylko na jedno z dwóch pytań. Kontrola długiego
 * dokumentu fragmentami jest celowa i ponowienie nic by w niej nie zmieniło.
 */
export function checkUnfinished(check: Check | undefined): boolean {
  if (!check) return false;
  return (
    check.status === 'timeout' ||
    check.status === 'skipped' ||
    (check.status === 'partial' && check.parts === 1)
  );
}

/**
 * Zdanie pokazywane, gdy lista rozbieżności jest pusta. Nigdy nie mówi, że dokument jest
 * spójny: podaje tylko, co faktycznie porównano, albo wprost, że kontroli nie wykonano.
 */
export function calmLine(check: Check | undefined): string {
  if (!check) return 'Rozbieżności w treści nie zostały sprawdzone.';
  if (check.status === 'skipped') {
    return 'Kontrola rozbieżności nie została wykonana, bo pytania kontrolne nie dostały odpowiedzi. Pusta lista nie oznacza, że dokument jest spójny.';
  }
  if (check.status === 'timeout') {
    return 'Kontrola rozbieżności nie zdążyła się zakończyć. Pusta lista nie oznacza, że dokument jest spójny.';
  }
  const compared = [
    ...(check.pairsCompared > 0
      ? [
          plural(
            check.pairsCompared,
            'porównanej parze zapisów',
            'porównanych parach zapisów',
            'porównanych parach zapisów',
          ),
        ]
      : []),
    ...(check.deadlinesCompared > 0
      ? [
          plural(
            check.deadlinesCompared,
            'sprawdzonym terminie',
            'sprawdzonych terminach',
            'sprawdzonych terminach',
          ),
        ]
      : []),
  ];
  if (compared.length === 0) {
    if (check.status === 'partial') {
      return 'Nie porównano żadnych zapisów, a kontrola była niepełna. Pusta lista nie oznacza, że dokument jest spójny.';
    }
    return check.pairsIncomplete > 0
      ? 'Nie porównano żadnych zapisów. Pusta lista nie oznacza, że dokument jest spójny.'
      : 'Kontrola została wykonana, ale model nie wskazał zapisów, które można ze sobą porównać.';
  }
  const found = `Nie wskazano rozbieżności w ${compared.join(' i ')}`;
  return check.status === 'partial' ? `${found}, ale kontrola była niepełna.` : `${found}.`;
}

/** Krótka uwaga o parach bez cytatów przy kontroli, która poza tym objęła cały dokument. */
export function incompletePairsNote(check: Check): string {
  const listed = check.pairsCompared + check.pairsIncomplete;
  if (check.pairsCompared === 0) {
    return listed === 1
      ? 'Model wskazał do porównania 1 parę zapisów, ale bez cytatów potrzebnych do jej sprawdzenia.'
      : `Żadnej z ${listed} wskazanych par zapisów nie udało się sprawdzić, bo brakowało cytatów.`;
  }
  return `Sprawdzono ${check.pairsCompared} z ${listed} par zapisów. W pozostałych brakowało cytatów.`;
}

/** Pełny opis zakresu kontroli rozbieżności, pokazywany w szczegółach technicznych. */
export function checkDetails(check: Check): string {
  if (check.status === 'timeout') {
    return 'Kontroli nie wykonano: model nie odpowiedział na pytania kontrolne w limicie czasu. Żadne zapisy nie zostały porównane.';
  }
  if (check.status === 'skipped') {
    return 'Kontroli nie wykonano: pytania kontrolne nie dostały poprawnej odpowiedzi. Żadne zapisy nie zostały porównane.';
  }
  const compared = [
    ...(check.pairsCompared > 0
      ? [`${plural(check.pairsCompared, 'parę', 'pary', 'par')} zapisów`]
      : []),
    ...(check.deadlinesCompared > 0
      ? [plural(check.deadlinesCompared, 'termin', 'terminy', 'terminów')]
      : []),
  ];
  const parts = [
    compared.length > 0
      ? `Porównano ${compared.join(' i ')}.`
      : 'Nie porównano żadnych par zapisów ani terminów.',
  ];
  if (check.pairsIncomplete > 0) {
    parts.push(`Pominięto ${plural(check.pairsIncomplete, 'parę', 'pary', 'par')} bez cytatu.`);
  }
  if (check.rejected > 0) {
    parts.push(
      `Odrzucono ${plural(check.rejected, 'pozycję', 'pozycje', 'pozycji')} z cytatem, którego nie ma w dokumencie.`,
    );
  }
  if (check.status === 'completed') {
    parts.push('Oba pytania kontrolne dostały cały odczytany tekst dokumentu z numerami stron.');
  } else if (check.parts > 1) {
    parts.push(
      `Kontrola była częściowa: tekst nie mieści się w jednym pytaniu, więc dokument sprawdzano w ${check.parts} fragmentach i zapisy z różnych fragmentów nie zostały ze sobą porównane.`,
    );
  } else {
    parts.push(
      'Kontrola była częściowa: odpowiedź przyszła tylko na jedno z dwóch pytań kontrolnych.',
    );
  }
  return parts.join(' ');
}
