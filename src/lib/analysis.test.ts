import { describe, expect, it } from 'vitest';
import { AnalysisSchema, type ModelResponse } from '../../shared/schema';
import { buildAnalysis } from './analysis';
import type { MergedPage } from './types';

const pages: MergedPage[] = [
  {
    page: 1,
    text: 'Umowa zawarta 15.05.2025 r. Wynagrodzenie 148 200,00 zł netto.\nHosting: 730 USD rocznie.',
    source: 'text',
    check: 'compared',
    hiddenLines: 2,
    numberDiff: null,
  },
  {
    page: 2,
    text: '## ANEKS\nAbonament 9 400,00 PLN netto od dnia 1 stycznia 2026 r.\nLiczba stanowisk: 12.',
    source: 'image',
    check: 'compared',
    hiddenLines: 0,
    numberDiff: null,
  },
];

const response: ModelResponse = {
  language: 'pl',
  type: 'umowa',
  title: 'Umowa ramowa',
  date: '2025-05-15',
  summarySentences: [
    'Umowa dotyczy wdrożenia.',
    'Wynagrodzenie to 148 200 zł netto.',
    'Aneks podnosi abonament.',
  ],
  keyPoints: ['Wdrożenie systemu', 'Abonament miesięczny', 'Aneks nr 1'],
  entities: { organizations: ['Alfa Transport'], people: [] },
  amounts: [
    {
      quote: 'Wynagrodzenie 148 200,00 zł netto',
      value: 148200,
      currency: 'PLN',
      context: 'wdrożenie netto',
      sourcePage: 1,
    },
    {
      quote: 'Abonament 9 400,00 PLN netto',
      value: 9400,
      currency: 'PLN',
      context: 'abonament po aneksie',
      sourcePage: 2,
    },
  ],
  dates: [
    {
      quote: 'Umowa zawarta 15.05.2025 r.',
      date: '2025-05-15',
      context: 'zawarcie',
      sourcePage: 1,
    },
    {
      quote: 'od dnia 1 stycznia 2026 r.',
      date: '2026-01-01',
      context: 'nowy abonament',
      sourcePage: 2,
    },
  ],
  keywords: ['serwis'],
};

const build = (override: Partial<ModelResponse> = {}, withPages = pages) =>
  buildAnalysis({
    fileName: 'umowa.pdf',
    totalPages: withPages.length,
    pages: withPages,
    model: 'test-model',
    response: { ...response, ...override },
    durationMs: 1234.6,
  });

/** Skrót: wynik dla jednej kwoty podanej przez model. */
const oneAmount = (amount: ModelResponse['amounts'][number]) =>
  build({ amounts: [amount] }).amounts[0];

const types = (analysis: ReturnType<typeof build>) => analysis.findings.map((item) => item.type);

describe('buildAnalysis', () => {
  it('składa wynik zgodny ze schematem, z polami wpisanymi przez kod', () => {
    const analysis = build();
    expect(AnalysisSchema.safeParse(analysis).success).toBe(true);
    expect(analysis.document).toMatchObject({ fileName: 'umowa.pdf', pages: 2 });
    expect(analysis.summary).toBe(
      'Umowa dotyczy wdrożenia. Wynagrodzenie to 148 200 zł netto. Aneks podnosi abonament.',
    );
    expect(analysis.meta).toMatchObject({
      model: 'test-model',
      durationMs: 1235,
      mode: 'full',
      pagesFromImage: [2],
    });
    expect(analysis.amounts.map((amount) => amount.verified)).toEqual([true, true]);
    expect(analysis.dates.map((date) => date.verified)).toEqual([true, true]);
    expect(analysis.amounts[1].sourceType).toBe('image');
    expect(types(analysis)).not.toContain('unverified_values');
  });

  it('nie potwierdza kwoty, gdy cytatu nie ma w dokumencie, i nie pokazuje takiego cytatu', () => {
    const amount = oneAmount({
      quote: 'Zmyślony cytat o hostingu',
      value: 730,
      currency: 'USD',
      context: 'hosting',
      sourcePage: 1,
    });
    expect(amount).toMatchObject({ verified: false, quote: '', sourcePage: 1 });
  });

  it('gdy model zmienił tylko skrajne słowo cytatu, potwierdza i pokazuje dosłowną resztę', () => {
    const amounts = [
      { ...response.amounts[0], quote: 'Wynagrodzeniem 148 200,00 zł netto' },
      { ...response.amounts[1], quote: 'Abonament 9 400,00 PLN brutto' },
    ];
    const result = build({ amounts });
    expect(result.amounts.map((amount) => [amount.quote, amount.verified])).toEqual([
      ['148 200,00 zł netto', true],
      ['Abonament 9 400,00 PLN', true],
    ]);
  });

  it('pomija procent i zero bez pokrycia wpisane na listę kwot, ale zostawia kwotę z procentem obok', () => {
    const page: MergedPage = {
      ...pages[0],
      text: 'Zaliczka wynosi 30% wynagrodzenia. Kara: 2% wartości, nie więcej niż 30 PLN dziennie.',
    };
    const amounts = [
      {
        quote: 'Zaliczka wynosi 30% wynagrodzenia',
        value: 30,
        currency: 'PLN',
        context: 'zaliczka',
        sourcePage: 1,
      },
      {
        quote: '2% wartości, nie więcej niż 30 PLN dziennie',
        value: 30,
        currency: 'PLN',
        context: 'limit kary',
        sourcePage: 1,
      },
    ];
    const zero = {
      quote: 'Zaliczka wynosi 30% wynagrodzenia',
      value: 0,
      currency: 'PLN',
      context: 'zero',
      sourcePage: 1,
    };
    const result = build({ amounts: [...amounts, zero], dates: [], date: null }, [page]);
    expect(result.amounts.map((amount) => amount.context)).toEqual(['limit kary']);
    expect(result.amounts[0].verified).toBe(true);
    expect(result.findings.some((item) => item.type === 'omitted_values')).toBe(true);
  });

  it('nie potwierdza kwoty w innej walucie niż ta w dokumencie', () => {
    const quote = 'Hosting: 730 USD rocznie';
    expect(
      oneAmount({ quote, value: 730, currency: 'EUR', context: 'h', sourcePage: 1 }),
    ).toMatchObject({ verified: false });
    expect(
      oneAmount({ quote, value: 730, currency: 'USD', context: 'h', sourcePage: 1 }),
    ).toMatchObject({ verified: true });
  });

  it('nie potwierdza kwoty, której nie ma w samym cytacie', () => {
    // Liczba stoi na tej stronie, ale w innym zdaniu niż przytoczone.
    const amount = oneAmount({
      quote: 'Umowa zawarta 15.05.2025 r.',
      value: 148200,
      currency: 'PLN',
      context: 'wynagrodzenie',
      sourcePage: 1,
    });
    expect(amount.verified).toBe(false);
  });

  it('poprawia numer strony, gdy cytat stoi jednoznacznie na innej', () => {
    const amount = oneAmount({
      quote: 'Abonament 9 400,00 PLN netto',
      value: 9400,
      currency: 'PLN',
      context: 'abonament',
      sourcePage: 1,
    });
    expect(amount).toMatchObject({ verified: true, sourcePage: 2, sourceType: 'image' });
  });

  it('nie zostawia numeru strony spoza dokumentu', () => {
    const amount = oneAmount({
      quote: 'nie ma takiego cytatu',
      value: 9400,
      currency: 'PLN',
      context: 'abonament',
      sourcePage: 99,
    });
    expect(amount).toMatchObject({ verified: false, sourcePage: 2 });
  });

  it('przyjmuje walutę z nagłówka strony, gdy wiersz tabeli jej nie powtarza', () => {
    const table: MergedPage[] = [
      {
        ...pages[0],
        text: 'Faktura. Wszystkie kwoty w PLN.\n[table]\nUsługa Netto VAT\nSerwis 55,00 23%',
      },
    ];
    const analysis = build(
      {
        date: null,
        dates: [],
        amounts: [
          { quote: 'Serwis 55,00 23%', value: 55, currency: 'PLN', context: 's', sourcePage: 1 },
        ],
      },
      table,
    );
    expect(analysis.amounts[0].verified).toBe(true);
  });

  it('pomija wartości, których nie ma nigdzie w dokumencie', () => {
    const analysis = build({
      dates: [
        ...response.dates,
        {
          quote: 'Umowa zawarta 15.05.2025 r.',
          date: '2025-05-29',
          context: 'wyliczona',
          sourcePage: 1,
        },
      ],
    });
    expect(analysis.dates.map((date) => date.date)).toEqual(['2025-05-15', '2026-01-01']);
    expect(
      analysis.findings.find((finding) => finding.type === 'omitted_values')?.description,
    ).toContain(': 1.');
  });

  it('zostawia jako niepotwierdzoną datę w zapisie, którego kod nie umie odczytać', () => {
    const german: MergedPage[] = [{ ...pages[0], text: 'Vertrag vom 12. März 2026 in Berlin.' }];
    const analysis = build(
      {
        date: null,
        amounts: [],
        dates: [
          { quote: 'Vertrag vom 12. März 2026', date: '2026-03-12', context: 'v', sourcePage: 1 },
        ],
      },
      german,
    );
    expect(analysis.dates).toMatchObject([{ date: '2026-03-12', verified: false }]);
  });

  it('nie potwierdza daty, gdy cytat jej nie zawiera', () => {
    const analysis = build({
      dates: [
        {
          quote: 'Wynagrodzenie 148 200,00 zł netto',
          date: '2025-05-15',
          context: 'z',
          sourcePage: 1,
        },
      ],
    });
    expect(analysis.dates[0].verified).toBe(false);
    expect(types(analysis)).toContain('unverified_values');
  });

  it('usuwa dokładne powtórzenie, ale zostawia tę samą kwotę z innego miejsca', () => {
    const same = response.amounts[0];
    const analysis = build({
      amounts: [
        same,
        { ...same, context: 'to samo innymi słowami' },
        { ...same, quote: '148 200,00 zł' },
      ],
    });
    expect(analysis.amounts).toHaveLength(2);
  });

  it('ostrzega, gdy daty dokumentu nie ma w treści', () => {
    expect(types(build({ date: '2024-01-01' }))).toContain('unverified_document_date');
    expect(types(build())).not.toContain('unverified_document_date');
  });

  it('zgłasza ukryty tekst bez cytowania jego treści', () => {
    const finding = build().findings.find((item) => item.type === 'hidden_text');
    expect(finding?.pages).toEqual([1]);
    expect(finding?.description).not.toContain('148');
  });

  it('zgłasza liczbę w podsumowaniu, której nie ma w dokumencie', () => {
    const analysis = build({
      summarySentences: [
        'Umowa dotyczy wdrożenia.',
        'Łączna wartość to 999 999 zł.',
        'Aneks podnosi abonament.',
      ],
    });
    expect(types(analysis)).toContain('unsupported_numbers');
    expect(types(build())).not.toContain('unsupported_numbers');
  });

  it('informuje o stronach odczytanych z obrazu i o tekście skierowanym do AI', () => {
    const analysis = build({ aiInstructionPages: [1] });
    expect(analysis.findings.find((finding) => finding.type === 'image_pages')?.pages).toEqual([2]);
    expect(analysis.findings.find((finding) => finding.type === 'ai_instruction')?.pages).toEqual([
      1,
    ]);
  });

  it('rozróżnia awarię OCR, stronę celowo pominiętą i stronę pustą', () => {
    const mixed: MergedPage[] = [
      { ...pages[0], check: 'failed' },
      { ...pages[1], source: 'text', check: 'skipped' },
      { page: 3, text: '', source: 'text', check: 'failed', hiddenLines: 0, numberDiff: null },
      { page: 4, text: '', source: 'text', check: 'compared', hiddenLines: 0, numberDiff: null },
    ];
    const analysis = build({}, mixed);
    const pagesOf = (type: string) => analysis.findings.find((item) => item.type === type)?.pages;
    expect(pagesOf('ocr_failed')).toEqual([1]);
    expect(pagesOf('not_compared')).toEqual([2]);
    expect(pagesOf('unreadable_pages')).toEqual([3]); // strona 4 jest pusta, a nie nieodczytana
    expect(analysis.meta).toMatchObject({ mode: 'selective', pagesOcrFailed: [1] });
  });
});

describe('buildAnalysis: rozbieżności w treści', () => {
  const conflict = {
    kind: 'conflict' as const,
    description: 'Dwie różne liczby stanowisk.',
    sources: [
      { page: 2, quote: 'Liczba stanowisk: 12' },
      { page: 1, quote: 'Wynagrodzenie 148 200,00 zł netto' },
    ],
  };

  it('zostawia rozbieżność, której oba cytaty stoją w dokumencie', () => {
    const analysis = build({ discrepancies: [conflict] });
    expect(analysis.discrepancies).toHaveLength(1);
    expect(analysis.discrepancies[0].sources.map((source) => source.page)).toEqual([2, 1]);
    expect(AnalysisSchema.safeParse(analysis).success).toBe(true);
  });

  it('poprawia stronę cytatu i pomija rozbieżność bez dwóch odnalezionych miejsc', () => {
    const analysis = build({
      discrepancies: [
        { ...conflict, sources: [{ page: 1, quote: 'Liczba stanowisk: 12' }, conflict.sources[1]] },
        { ...conflict, sources: [conflict.sources[0], { page: 1, quote: 'Stanowisk jest 14' }] },
        { ...conflict, sources: [conflict.sources[0], conflict.sources[0]] },
      ],
    });
    expect(analysis.discrepancies).toHaveLength(1);
    expect(analysis.discrepancies[0].sources[0].page).toBe(2);
    expect(
      analysis.findings.find((item) => item.type === 'omitted_discrepancies')?.description,
    ).toContain(': 2.');
  });

  it('pokazuje najwyżej osiem rozbieżności i mówi, że było ich więcej', () => {
    const many = Array.from({ length: 11 }, (_, index) => ({
      ...conflict,
      description: `Różnica numer ${index + 1}.`,
    }));
    const analysis = build({ discrepancies: many });
    expect(analysis.discrepancies).toHaveLength(8);
    expect(
      analysis.findings.find((item) => item.type === 'more_discrepancies')?.description,
    ).toContain('11');
  });

  it('bez rozbieżności zwraca pustą listę', () => {
    expect(build().discrepancies).toEqual([]);
  });
});
