import { describe, expect, it } from 'vitest';
import { AnalysisSchema, type Discrepancy } from '../../shared/schema';
import { certaintyOf, entriesOf, groupIssues, issuePages, issueTitle } from './issues';

/** Pozycja listy rozbieżności z domyślnymi polami; "over" nadpisuje wybrane. */
const item = (over: Partial<Discrepancy>): Discrepancy => ({
  id: 'r1',
  kind: 'conflict',
  severity: 'high',
  certainty: null,
  status: 'needs_review',
  subject: null,
  description: 'Opis.',
  sources: [
    { page: 4, quote: 'a' },
    { page: 1, quote: 'b' },
  ],
  related: [],
  calculation: null,
  ...over,
});
const calculation = { result: '2026-01-15', basis: 'podstawa', assumptions: 'założenia' };

describe('certaintyOf: pewność to co innego niż waga', () => {
  it('potwierdzona jest tylko różnica wyliczona przez aplikację', () => {
    expect(certaintyOf('deadline', true)).toBe('confirmed');
    expect(certaintyOf('deadline', false)).toBe('possible');
  });

  it('sprzeczność wskazana przez model jest najwyżej możliwa, mimo wagi "high"', () => {
    expect(certaintyOf('conflict', false)).toBe('possible');
    expect(certaintyOf('conflict', true)).toBe('possible');
  });

  it('zmiana warunków i przybliżenie nie są błędem', () => {
    expect(certaintyOf('amendment', false)).toBeNull();
    expect(certaintyOf('approximation', false)).toBeNull();
  });
});

describe('groupIssues: co jest alarmem, a co zwykłym powiązaniem', () => {
  const list = [
    item({ id: 'r1', kind: 'conflict', certainty: 'possible' }),
    item({ id: 'r2', kind: 'amendment', severity: 'info', status: 'information' }),
    item({ id: 'r3', kind: 'deadline', certainty: 'confirmed', calculation }),
    item({ id: 'r4', kind: 'reading_error', severity: 'medium', certainty: 'possible' }),
    item({ id: 'r5', kind: 'approximation', severity: 'medium' }),
  ];
  const groups = groupIssues(list);

  it('aneks zmieniający stawkę nie trafia do licznika rozbieżności', () => {
    expect(groups.alarms.map((entry) => entry.id)).toEqual(['r3', 'r1']);
    expect(groups.relations.map((entry) => entry.id)).toEqual(['r2', 'r5']);
  });

  it('potwierdzona różnica stoi przed możliwą', () => {
    expect(groups.alarms.map((entry) => entry.certainty)).toEqual(['confirmed', 'possible']);
  });

  it('ryzyko błędu odczytu jest osobno', () => {
    expect(groups.readingRisks.map((entry) => entry.id)).toEqual(['r4']);
  });

  it('wynik z historii bez pola "certainty" dostaje pewność wyliczoną z rodzaju', () => {
    const old = groupIssues([
      item({ id: 'r1', kind: 'deadline', certainty: null, calculation }),
      item({ id: 'r2', kind: 'conflict', certainty: null }),
      item({ id: 'r3', kind: 'amendment', certainty: null }),
    ]);
    expect(old.alarms.map((entry) => [entry.id, entry.certainty])).toEqual([
      ['r1', 'confirmed'],
      ['r2', 'possible'],
    ]);
    expect(old.relations).toHaveLength(1);
  });

  it('pusta lista daje puste grupy', () => {
    expect(groupIssues([])).toEqual({ alarms: [], readingRisks: [], relations: [] });
  });
});

describe('opisy pozycji', () => {
  it('tytułem jest temat, a bez tematu nazwa rodzaju', () => {
    expect(issueTitle(item({ subject: ' Liczba stanowisk ' }))).toBe('Liczba stanowisk');
    expect(issueTitle(item({ kind: 'deadline' }))).toBe('Niezgodny termin');
  });

  it('strony źródeł są uporządkowane i bez powtórzeń', () => {
    const sources = [
      { page: 8, quote: 'a' },
      { page: 1, quote: 'b' },
      { page: 8, quote: 'c' },
    ];
    expect(issuePages(item({ sources }))).toEqual([1, 8]);
  });
});

describe('entriesOf: rozbieżności i zwykłe powiązania jedną listą', () => {
  const analysis = AnalysisSchema.parse({
    document: {
      fileName: 'a.pdf',
      pages: 4,
      language: 'pl',
      type: 'inne',
      title: null,
      date: null,
    },
    summary: 'Opis.',
    keyPoints: ['a', 'b', 'c'],
    entities: { organizations: [], people: [] },
    amounts: [],
    dates: [],
    keywords: [],
    discrepancies: [item({ id: 'r1', kind: 'conflict', certainty: 'possible' })],
    relations: [
      {
        id: 'p1',
        subject: 'opłata roczna',
        sources: [
          { page: 2, quote: 'opłata roczna 300 zł' },
          { page: 4, quote: 'rocznie 300 zł' },
        ],
        related: ['a2'],
      },
    ],
    meta: {
      schemaVersion: '1.4',
      analyzedAt: '2026-01-01T00:00:00.000Z',
      model: 'm',
      durationMs: 1,
      mode: 'full',
      pagesFromImage: [],
      pagesCompared: [1, 2, 3, 4],
      pagesNotCompared: [],
      pagesUnreadable: [],
    },
    findings: [],
  });

  it('powiązanie dostaje postać pozycji listy, z własnym rodzajem i bez pewności', () => {
    const entries = entriesOf(analysis);
    expect(entries.map((entry) => entry.id)).toEqual(['r1', 'p1']);
    expect(entries[1]).toMatchObject({ kind: 'same', certainty: null, status: 'information' });
    expect(issueTitle(entries[1])).toBe('opłata roczna');
    expect(issuePages(entries[1])).toEqual([2, 4]);
  });

  it('powiązanie nigdy nie wchodzi do licznika rozbieżności', () => {
    const groups = groupIssues(entriesOf(analysis));
    expect(groups.alarms.map((entry) => entry.id)).toEqual(['r1']);
    expect(groups.relations.map((entry) => entry.id)).toEqual(['p1']);
    expect(certaintyOf('same', false)).toBeNull();
  });

  it('wynik z historii bez pola "relations" ma pustą listę powiązań', () => {
    const old = AnalysisSchema.parse({ ...analysis, relations: undefined });
    expect(entriesOf(old).map((entry) => entry.id)).toEqual(['r1']);
  });
});
