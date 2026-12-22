import { describe, expect, it } from 'vitest';
import { AnalysisSchema, type Analysis } from '../../shared/schema';
import { plural } from './format';
import {
  calmLine,
  checkDetails,
  checkScopeNote,
  checkUnfinished,
  incompletePairsNote,
  pageRanges,
  readingScope,
} from './scope';

/** Buduje poprawny wynik z podanymi stronami; reszta pól jest najkrótsza z możliwych. */
function analysisWith(pages: number, meta: Partial<Analysis['meta']>): Analysis {
  return AnalysisSchema.parse({
    document: { fileName: 'a.pdf', pages, language: 'pl', type: 'inne', title: null, date: null },
    summary: 'Opis.',
    keyPoints: ['a', 'b', 'c'],
    entities: { organizations: [], people: [] },
    amounts: [],
    dates: [],
    keywords: [],
    meta: {
      schemaVersion: '1.3',
      analyzedAt: '2026-01-01T00:00:00.000Z',
      model: 'm',
      durationMs: 1,
      mode: 'selective',
      pagesFromImage: [],
      pagesCompared: [],
      pagesNotCompared: [],
      pagesUnreadable: [],
      ...meta,
    },
    findings: [],
  });
}

describe('pageRanges', () => {
  it('skleja kolejne strony w zakresy', () => {
    expect(pageRanges([1, 2, 3, 5])).toBe('1–3, 5');
    expect(pageRanges([7])).toBe('7');
    expect(pageRanges([])).toBe('');
  });

  it('porządkuje i usuwa powtórzenia', () => {
    expect(pageRanges([4, 2, 3, 3, 9])).toBe('2–4, 9');
  });
});

describe('readingScope', () => {
  it('oddziela strony puste od porównanych i nie ogłasza pełnej kontroli przy awarii', () => {
    const scope = readingScope(
      analysisWith(4, {
        pagesCompared: [1, 2],
        pagesOcrFailed: [3],
        pagesUnreadable: [4],
        pageChecks: [
          { page: 1, source: 'mixed', check: 'compared' },
          { page: 2, source: 'none', check: 'empty' },
          { page: 3, source: 'text', check: 'incomplete' },
          { page: 4, source: 'none', check: 'failed' },
        ],
      }),
    );
    expect(scope.compared).toEqual([1]);
    expect(scope.blank).toEqual([2]);
    expect(scope.troubled).toEqual([3]);
    expect(scope.unreadable).toEqual([4]);
    expect(scope.complete).toBe(false);
  });

  it('uznaje kontrolę za pełną, gdy każda strona jest porównana albo pusta', () => {
    const scope = readingScope(
      analysisWith(2, {
        pagesCompared: [1, 2],
        pageChecks: [
          { page: 1, source: 'text', check: 'compared' },
          { page: 2, source: 'none', check: 'empty' },
        ],
      }),
    );
    expect(scope.complete).toBe(true);
  });

  it('czyta starszy wynik z historii, który nie ma stanu każdej strony', () => {
    const scope = readingScope(
      analysisWith(30, {
        pagesCompared: [1, 2, 3],
        pagesNotCompared: [4, 5],
        pagesFromImage: [3],
      }),
    );
    expect(scope.compared).toEqual([1, 2, 3]);
    expect(scope.textOnly).toEqual([4, 5]);
    expect(scope.fromImage).toEqual([3]);
    expect(scope.complete).toBe(false);
  });
});

describe('plural', () => {
  it('odmienia liczebniki po polsku', () => {
    expect(plural(1, 'strona', 'strony', 'stron')).toBe('1 strona');
    expect(plural(3, 'strona', 'strony', 'stron')).toBe('3 strony');
    expect(plural(12, 'strona', 'strony', 'stron')).toBe('12 stron');
    expect(plural(22, 'strona', 'strony', 'stron')).toBe('22 strony');
    expect(plural(5, 'strona', 'strony', 'stron')).toBe('5 stron');
  });
});

describe('checkScopeNote: czego nie objęła kontrola rozbieżności', () => {
  const check = (status: 'completed' | 'partial', parts: number) => ({
    status,
    parts,
    pairsCompared: 4,
    pairsIncomplete: 0,
    deadlinesCompared: 1,
    rejected: 0,
  });

  it('pełna kontrola całego odczytanego tekstu nie potrzebuje dopisku', () => {
    expect(checkScopeNote(analysisWith(3, { consistencyCheck: check('completed', 1) }))).toBeNull();
  });

  it('mówi o fragmentach, gdy tekst nie zmieścił się w jednym pytaniu', () => {
    const note = checkScopeNote(analysisWith(200, { consistencyCheck: check('partial', 4) }));
    expect(note).toContain('w 4 fragmentach');
  });

  it('mówi o brakującej odpowiedzi, gdy część pytań zawiodła', () => {
    const note = checkScopeNote(analysisWith(3, { consistencyCheck: check('partial', 1) }));
    expect(note).toContain('tylko na jedno z dwóch pytań');
  });

  it('wymienia strony z nieodczytaną treścią także przy pełnej kontroli reszty', () => {
    const note = checkScopeNote(
      analysisWith(9, { consistencyCheck: check('completed', 1), pagesUnreadable: [4, 5, 8] }),
    );
    expect(note).toBe('Poza kontrolą zostały strony 4–5, 8, bo nie udało się odczytać ich treści.');
  });

  it('podaje liczbę par, których nie dało się sprawdzić, także przy statusie "zakończona"', () => {
    const note = checkScopeNote(
      analysisWith(3, { consistencyCheck: { ...check('completed', 1), pairsIncomplete: 7 } }),
    );
    expect(note).toBe(
      'Model wypisał do porównania 11 par zapisów, ale 7 par nie miało obu cytatów i nie dało się ich sprawdzić.',
    );
  });

  it('to osobna sprawa niż porównanie stron z obrazem', () => {
    // Każda strona porównana z obrazem, a kontrola spójności i tak tylko częściowa.
    const analysis = analysisWith(2, {
      pagesCompared: [1, 2],
      mode: 'full',
      consistencyCheck: check('partial', 3),
    });
    expect(readingScope(analysis).complete).toBe(true);
    expect(checkScopeNote(analysis)).not.toBeNull();
  });
});

describe('komunikaty kontroli rozbieżności przy pustej liście', () => {
  const check = (
    status: 'completed' | 'partial' | 'skipped' | 'timeout',
    over: Partial<{
      parts: number;
      pairsCompared: number;
      pairsIncomplete: number;
      deadlinesCompared: number;
      rejected: number;
    }> = {},
  ) => ({
    status,
    parts: 1,
    pairsCompared: 0,
    pairsIncomplete: 0,
    deadlinesCompared: 0,
    rejected: 0,
    ...over,
  });

  it('nie sugeruje braku rozbieżności, gdy kontroli nie wykonano', () => {
    for (const status of ['timeout', 'skipped'] as const) {
      const line = calmLine(check(status));
      expect(line).not.toContain('Nie wskazano rozbieżności');
      expect(line).toContain('Pusta lista nie oznacza, że dokument jest spójny.');
      expect(checkDetails(check(status))).toContain('Kontroli nie wykonano');
      expect(checkDetails(check(status))).not.toContain('Porównano');
    }
    expect(calmLine(undefined)).toBe('Rozbieżności w treści nie zostały sprawdzone.');
  });

  it('przy zerze porównanych par nie pisze o "0 parach"', () => {
    const none = calmLine(check('completed'));
    expect(none).toBe(
      'Kontrola została wykonana, ale model nie wskazał zapisów, które można ze sobą porównać.',
    );
    const lost = check('completed', { pairsIncomplete: 3 });
    expect(calmLine(lost)).toContain('Nie porównano żadnych zapisów.');
    expect(calmLine(lost)).not.toContain('Nie wskazano rozbieżności');
    expect(incompletePairsNote(lost)).toBe(
      'Żadnej z 3 wskazanych par zapisów nie udało się sprawdzić, bo brakowało cytatów.',
    );
    expect(calmLine(check('partial'))).not.toContain('Nie wskazano rozbieżności');
    expect(checkDetails(check('completed'))).toContain(
      'Nie porównano żadnych par zapisów ani terminów.',
    );
    for (const text of [none, calmLine(lost), calmLine(check('partial')), checkDetails(lost)]) {
      expect(text).not.toMatch(/\b0 par/);
    }
  });

  it('podaje, co faktycznie porównano', () => {
    expect(calmLine(check('completed', { pairsCompared: 5, deadlinesCompared: 1 }))).toBe(
      'Nie wskazano rozbieżności w 5 porównanych parach zapisów i 1 sprawdzonym terminie.',
    );
    expect(calmLine(check('completed', { deadlinesCompared: 2 }))).toBe(
      'Nie wskazano rozbieżności w 2 sprawdzonych terminach.',
    );
    expect(calmLine(check('partial', { pairsCompared: 1 }))).toBe(
      'Nie wskazano rozbieżności w 1 porównanej parze zapisów, ale kontrola była niepełna.',
    );
    expect(incompletePairsNote(check('completed', { pairsCompared: 4, pairsIncomplete: 2 }))).toBe(
      'Sprawdzono 4 z 6 par zapisów. W pozostałych brakowało cytatów.',
    );
    expect(checkDetails(check('completed', { deadlinesCompared: 2, rejected: 1 }))).toBe(
      'Porównano 2 terminy. Odrzucono 1 pozycję z cytatem, którego nie ma w dokumencie. Oba pytania kontrolne dostały cały odczytany tekst dokumentu z numerami stron.',
    );
  });

  it('proponuje ponowienie tylko wtedy, gdy może ono coś zmienić', () => {
    expect(checkUnfinished(check('timeout'))).toBe(true);
    expect(checkUnfinished(check('skipped'))).toBe(true);
    expect(checkUnfinished(check('partial'))).toBe(true);
    // Długi dokument sprawdzany celowo fragmentami: ponowienie da ten sam zakres.
    expect(checkUnfinished(check('partial', { parts: 4 }))).toBe(false);
    expect(checkUnfinished(check('completed'))).toBe(false);
    expect(checkUnfinished(undefined)).toBe(false);
  });
});
