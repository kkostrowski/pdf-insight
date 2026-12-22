import { describe, expect, it } from 'vitest';
import { AnalysisSchema } from '../../shared/schema';
import type { PageLayout } from './locate';
import { buildSpots, issuesOf, marksOnPage, relatedSpots, toneOf } from './targets';
import type { NativePiece } from './types';

/** Dowód przy każdej pozycji: skąd pochodzi i czy jest potwierdzona. */
const proof = { sourceType: 'text', verified: true };

/** Kwota i data do przykładowego wyniku. */
function amount(id: string, value: number, quote: string, sourcePage: number) {
  return { id, value, currency: 'PLN', context: 'opis', quote, sourcePage, ...proof };
}
function date(id: string, iso: string, quote: string, sourcePage: number) {
  return { id, date: iso, context: 'opis', quote, sourcePage, ...proof };
}

/** Wynik analizy z dwiema datami o tej samej wartości i dwiema kwotami o tej samej wartości. */
const analysis = AnalysisSchema.parse({
  document: { fileName: 'u.pdf', pages: 3, language: 'pl', type: 'umowa', title: 'U', date: null },
  summary: 'Zdanie pierwsze. Zdanie drugie. Zdanie trzecie.',
  keyPoints: ['a', 'b', 'c'],
  entities: { organizations: [], people: [] },
  amounts: [
    amount('a1', 5000, 'Etap pierwszy ... 5 000,00 zł', 1),
    amount('a2', 5000, 'Etap czwarty ... 5 000,00 zł', 1),
    amount('a3', 900, '', 2),
  ],
  dates: [
    date('d1', '2029-06-30', 'Cennik obowiązuje do 30.06.2029', 1),
    date('d2', '2029-06-30', 'Abonament do 30.06.2029', 3),
    date('d3', '2026-01-10', 'zawarta 10.01.2026', 1),
    date('d4', '2026-01-27', 'Termin płatności: 27.01.2026', 3),
  ],
  keywords: [],
  discrepancies: [
    {
      id: 'r1',
      kind: 'deadline',
      certainty: 'confirmed',
      description: 'Termin z reguły różni się od daty.',
      sources: [
        { page: 2, quote: 'w terminie 14 dni' },
        { page: 1, quote: 'zawarta 10.01.2026' },
        { page: 3, quote: 'Termin płatności: 27.01.2026' },
      ],
      related: ['d3', 'd4'],
      calculation: { result: '2026-01-24', basis: 'podstawa', assumptions: 'założenia' },
    },
    {
      id: 'r2',
      kind: 'amendment',
      description: 'Aneks zmienia abonament.',
      sources: [
        { page: 1, quote: 'Cennik obowiązuje do 30.06.2029' },
        { page: 3, quote: 'Abonament do 30.06.2029' },
      ],
      related: ['d1', 'd2'],
    },
  ],
  meta: {
    schemaVersion: '1.3',
    analyzedAt: '2026-12-22T00:00:00.000Z',
    model: 'test',
    durationMs: 1,
    mode: 'full',
    pagesFromImage: [],
    pagesCompared: [1, 2, 3],
    pagesNotCompared: [],
    pagesUnreadable: [],
  },
  findings: [],
});

describe('buildSpots: miejsca do pokazania w dokumencie', () => {
  const spots = buildSpots(analysis);

  it('każda kwota i data z cytatem ma własne miejsce, także przy tej samej wartości', () => {
    const facts = spots.filter((spot) => spot.tone === 'fact');
    expect(facts.map((spot) => spot.key)).toEqual(['a1', 'a2', 'd1', 'd2', 'd3', 'd4']);
    expect(spots.find((spot) => spot.key === 'd1')?.page).toBe(1);
    expect(spots.find((spot) => spot.key === 'd2')?.page).toBe(3);
  });

  it('pozycja bez cytatu nie dostaje miejsca', () => {
    expect(spots.some((spot) => spot.key === 'a3')).toBe(false);
  });

  it('źródła rozbieżności mają kolor według pewności, a aneks jest powiązaniem', () => {
    expect(spots.filter((spot) => spot.owner === 'r1').map((spot) => spot.tone)).toEqual([
      'confirmed',
      'confirmed',
      'confirmed',
    ]);
    expect(spots.filter((spot) => spot.owner === 'r2').map((spot) => spot.tone)).toEqual([
      'relation',
      'relation',
    ]);
  });
});

describe('relatedSpots: powiązania tylko z wyniku analizy', () => {
  const spots = buildSpots(analysis);
  const keys = (key: string) => relatedSpots(analysis, spots, key).map((spot) => spot.key);

  it('data z listy "related" prowadzi do źródeł swojej rozbieżności', () => {
    expect(keys('d3')).toEqual(['r1:0', 'r1:1', 'r1:2']);
  });

  it('dwie daty o tej samej wartości nie łączą się ze sobą przez samą liczbę', () => {
    expect(keys('d1')).toEqual(['r2:0', 'r2:1']);
    expect(keys('d1')).not.toContain('d2');
  });

  it('dwie kwoty o tej samej wartości bez wspólnej pozycji nie mają powiązań', () => {
    expect(keys('a1')).toEqual([]);
    expect(keys('a2')).toEqual([]);
  });

  it('źródło rozbieżności prowadzi do pozostałych jej źródeł', () => {
    expect(keys('r1:1')).toEqual(['r1:0', 'r1:2']);
  });

  it('nieznany klucz nie ma powiązań', () => {
    expect(keys('zzz')).toEqual([]);
  });

  it('issuesOf podaje pozycje dotyczące danej wartości', () => {
    expect(issuesOf(analysis, 'd4').map((item) => item.id)).toEqual(['r1']);
    expect(issuesOf(analysis, 'a1')).toEqual([]);
    expect(issuesOf(analysis, '')).toEqual([]);
  });
});

describe('zwykłe powiązania: ten sam zapis w dwóch miejscach', () => {
  // Kwota a1 ze strony 1 jest powtórzona na stronie 3; druga pozycja nie ma żadnej kwoty na liście.
  const linked = AnalysisSchema.parse({
    ...analysis,
    relations: [
      {
        id: 'p1',
        subject: 'opłata za etap pierwszy',
        sources: [
          { page: 1, quote: 'Etap pierwszy ... 5 000,00 zł' },
          { page: 3, quote: 'etap pierwszy: 5 000,00 zł' },
        ],
        related: ['a1'],
      },
      {
        id: 'p2',
        subject: 'liczba licencji',
        sources: [
          { page: 1, quote: 'obejmuje 2 400 licencji' },
          { page: 2, quote: 'łącznie 2 400 licencji' },
        ],
        related: [],
      },
    ],
  });
  const spots = buildSpots(linked);
  const keys = (key: string) => relatedSpots(linked, spots, key).map((spot) => spot.key);

  it('kwota prowadzi do obu miejsc powiązania, a każde z nich do drugiego', () => {
    expect(keys('a1')).toEqual(['p1:0', 'p1:1']);
    expect(keys('p1:0')).toEqual(['p1:1']);
    expect(keys('p1:1')).toEqual(['p1:0']);
  });

  it('druga kwota o tej samej wartości nadal nie ma powiązań', () => {
    expect(keys('a2')).toEqual([]);
  });

  it('powiązanie bez żadnej kwoty na liście też ma swoje miejsca w dokumencie', () => {
    expect(spots.filter((spot) => spot.owner === 'p2').map((spot) => spot.page)).toEqual([1, 2]);
    expect(keys('p2:0')).toEqual(['p2:1']);
  });

  it('jest pokazywane jako powiązanie, nigdy jako alarm', () => {
    const [entry] = issuesOf(linked, 'a1');
    expect(entry).toMatchObject({ id: 'p1', kind: 'same', certainty: null });
    expect(toneOf(entry, linked)).toBe('relation');
    expect(spots.find((spot) => spot.key === 'p1:0')?.tone).toBe('relation');
  });
});

describe('marksOnPage: podświetlenia jednej strony', () => {
  /** Wiersz tekstu: 10 jednostek szerokości na znak. */
  function line(text: string, y: number): NativePiece[] {
    let x = 100;
    return text
      .split(/( )/)
      .filter(Boolean)
      .map((token, index, all) => {
        const piece = {
          str: token,
          x: x + token.length * 5,
          y: y + 5,
          eol: index === all.length - 1,
          box: [x, y, x + token.length * 10, y + 10] as [number, number, number, number],
        };
        x += token.length * 10;
        return piece;
      });
  }
  const layouts: PageLayout[] = [
    {
      page: 1,
      pieces: [
        ...line('Etap pierwszy analiza 5 000,00 zł', 100),
        ...line('Etap czwarty testy 5 000,00 zł', 120),
        ...line('Umowa zawarta 10.01.2026 r.', 200),
      ],
      blocks: null,
    },
  ];
  const marks = marksOnPage(buildSpots(analysis), layouts, 1);

  it('dwa etapy o tej samej kwocie są podświetlone w swoich wierszach', () => {
    const rowOf = (key: string) => marks.find((mark) => mark.key === key)?.boxes[0][1];
    expect(rowOf('a1')).toBe(100);
    expect(rowOf('a2')).toBe(120);
  });

  it('miejsce, którego cytatu nie ma na stronie, nie dostaje zgadywanego prostokąta', () => {
    expect(marks.some((mark) => mark.key === 'd1')).toBe(false);
    expect(marks.map((mark) => mark.key)).toEqual(['a1', 'a2', 'd3', 'r1:1']);
  });

  it('strona bez układu nie ma podświetleń', () => {
    expect(marksOnPage(buildSpots(analysis), layouts, 3)).toEqual([]);
  });
});
