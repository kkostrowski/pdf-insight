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

describe('Potwierdzanie wartości w miejscu cytatu', () => {
  /** Skrót: wynik dla kwot podanych przez model do jednej strony o podanej treści. */
  const amountsFor = (
    text: string,
    amounts: Array<{ value: number; currency: string; quote: string; context?: string }>,
  ) =>
    build(
      {
        amounts: amounts.map((amount) => ({ context: 'Kwota', sourcePage: 1, ...amount })),
        dates: [],
        date: null,
      },
      [{ ...pages[0], text }],
    );

  it('kwota z mnożnikiem bez odnalezionego cytatu idzie do ostrzeżeń, nie do tabeli', () => {
    const result = amountsFor('Dopłaty wynosiły 7 mld zł.', [
      { value: 7, currency: 'PLN', context: 'Dopłaty (mld zł)', quote: 'cytat, którego nie ma' },
    ]);
    expect(result.amounts).toEqual([]);
    const warning = result.findings.find((finding) => finding.type === 'unverified_scale');
    expect(warning?.description).toContain('7 PLN (Dopłaty (mld zł))');
    expect(warning?.pages).toEqual([1]);
    expect(result.meta.omitted?.duplicates).toBe(0);
  });

  it('rozwija jednoznaczny mnożnik i nie dubluje kwoty podanej na dwa sposoby', () => {
    const text = 'Łączna kwota dopłat wyniosła 61,3 mld zł w 2020 r.';
    const result = amountsFor(text, [
      { value: 61.3, currency: 'PLN', quote: text },
      { value: 61_300_000_000, currency: 'PLN', quote: text },
    ]);
    expect(result.amounts.map((a) => [a.value, a.verified])).toEqual([[61_300_000_000, true]]);
  });

  it('nie rozwija kwoty, gdy mnożnik dopisał w cytacie model, a strona go nie ma', () => {
    const result = amountsFor('Koszt 7 zł', [{ value: 7, currency: 'PLN', quote: '7 mld zł' }]);
    expect(result.amounts.some((a) => a.value === 7_000_000_000)).toBe(false);
  });

  it('nie rozwija kwoty w walucie innej niż podana przez model', () => {
    const text = 'Budżet 3,5 mln USD';
    const result = amountsFor(text, [{ value: 3.5, currency: 'PLN', quote: text }]);
    expect(result.amounts).toEqual([]);
    expect(result.findings.some((finding) => finding.type === 'unverified_scale')).toBe(true);
  });

  it.each([
    ['38,4 mld zł w 2019 r.', 38_400_000_000, 38.4, 'PLN'],
    ['wynosiła średnio 7 mld zł', 7_000_000_000, 7, 'PLN'],
    ['Budżet 5,6 mln zł', 5_600_000, 5.6, 'PLN'],
    ['Zaliczka 14 tys. PLN', 14_000, 14, 'PLN'],
    ['Contract amount 2.5 million USD', 2_500_000, 2.5, 'USD'],
    ['Do zapłaty 43 915,20 PLN', 43_915.2, 915.2, 'PLN'],
    ['Wynagrodzenie 271 300 PLN', 271_300, 300, 'PLN'],
  ] as const)('w zapisie "%s" potwierdza tylko pełną kwotę', (text, good, bad, currency) => {
    const result = amountsFor(text, [
      { value: good, currency, quote: text },
      { value: bad, currency, quote: text },
    ]);
    expect(result.amounts.filter((a) => a.verified).map((a) => a.value)).toEqual([good]);
  });

  it.each([
    ['Wynagrodzenie 271 300 PLN', '300 PLN', 300],
    ['Budżet 5,6 mln zł', 'Budżet 5,6', 5.6],
  ] as const)('cytat urwany w środku kwoty "%s" niczego nie potwierdza', (text, quote, value) => {
    const result = amountsFor(text, [{ value, currency: 'PLN', quote }]);
    expect(result.amounts.some((a) => a.verified)).toBe(false);
  });

  it.each([
    ['Cost 1,350,000 USD', 1350, 'USD'],
    ['Koszt 1.350.000 PLN', 1350, 'PLN'],
    ['Cost 1,350,000.50 USD', 1350, 'USD'],
    ['Cost 2,750 million USD', 2750, 'USD'],
  ] as const)('z zapisu "%s" nie potwierdza samego początku liczby', (text, value, currency) => {
    const result = amountsFor(text, [{ value, currency, quote: text }]);
    expect(result.amounts.some((a) => a.verified)).toBe(false);
  });

  it.each([
    ['Cost 1,350,000 USD', 1350000, 'USD'],
    ['Koszt 1.350.000 PLN', 1350000, 'PLN'],
    ['Total 1,350.00 USD', 1350, 'USD'],
    ['Razem 1.350,00 PLN', 1350, 'PLN'],
    ['Budget 1,350,000.50 USD', 1350000.5, 'USD'],
    ['Fee USD 12.50 per unit. Budget 2,750 million USD', 2750000000, 'USD'],
  ] as const)('zapis "%s" potwierdza pełną kwotę', (text, value, currency) => {
    const result = amountsFor(text, [{ value, currency, quote: text }]);
    expect(result.amounts.map((a) => [a.value, a.verified])).toEqual([[value, true]]);
  });

  it.each([2.4, 2400])(
    'zapis "2,400" bez innych liczb w dokumencie nie potwierdza wartości %s',
    (value) => {
      const result = amountsFor('Total due: USD 2,400 by June', [
        { value, currency: 'USD', quote: 'Total due: USD 2,400' },
      ]);
      expect(result.amounts.map((a) => [a.value, a.verified])).toEqual([[value, false]]);
    },
  );

  it.each([
    // Ułamki pisane kropką albo przecinek w roli grup tysięcy: "2,400" to dwa tysiące czterysta.
    ['Fee USD 12.50 per unit. Total due: USD 2,400 by June', 'Total due: USD 2,400', 2400, 2.4],
    ['Budget USD 3,600,000. Total due: USD 2,400 by June', 'Total due: USD 2,400', 2400, 2.4],
    // Ułamki pisane przecinkiem: "2,400" to dwa i cztery dziesiąte, a "2.400" to dwa tysiące.
    ['Stawka 12,50 USD za sztukę. Dopłata USD 2,400 za kilogram', 'Dopłata USD 2,400', 2.4, 2400],
    ['Stawka 12,50 USD za sztukę. Dopłata USD 2.400 łącznie', 'Dopłata USD 2.400', 2400, 2.4],
  ] as const)(
    'dwuznaczny zapis czyta tak, jak dokument pisze inne liczby: "%s"',
    (text, quote, right, wrong) => {
      const verifiedFor = (value: number) =>
        amountsFor(text, [{ value, currency: 'USD', quote }]).amounts.some((a) => a.verified);
      expect(verifiedFor(right)).toBe(true);
      expect(verifiedFor(wrong)).toBe(false);
    },
  );

  it('przy sprzecznych zapisach liczb w dokumencie dwuznacznej kwoty nie potwierdza', () => {
    const text = 'Rate 12,50 USD. Budget USD 3,600,000. Total due: USD 2,400 by June';
    const result = amountsFor(text, [
      { value: 2400, currency: 'USD', quote: 'Total due: USD 2,400' },
    ]);
    expect(result.amounts.map((a) => [a.value, a.verified])).toEqual([[2400, false]]);
  });

  it('znak, który po ujednoliceniu zmienia długość tekstu, nie przesuwa miejsca kwoty', () => {
    // "ﬁ" to jedna litera w pliku i dwie po ujednoliceniu, "…" to trzy kropki.
    const result = amountsFor('Proﬁt ﬁnalny… wynosi 271 300 PLN netto', [
      { value: 271_300, currency: 'PLN', quote: '271 300 PLN' },
    ]);
    expect(result.amounts.map((a) => [a.value, a.verified])).toEqual([[271_300, true]]);
  });

  it('kwota rozbita między dwa wiersze albo pisana z twardą spacją jest jedną liczbą', () => {
    const split = amountsFor('Razem do zapłaty 512\n600,00 zł brutto', [
      { value: 512_600, currency: 'PLN', quote: 'Razem do zapłaty 512 600,00 zł' },
    ]);
    const hardSpace = amountsFor('Razem 512\u00a0600,00\u00a0zł brutto', [
      { value: 512_600, currency: 'PLN', quote: 'Razem 512 600,00 zł' },
    ]);
    expect(split.amounts[0].verified).toBe(true);
    expect(hardSpace.amounts[0].verified).toBe(true);
  });

  it('w wierszu tabeli liczba zlana z sąsiednią komórką zostaje bez potwierdzenia', () => {
    // "2" (ilość) i "450,00" (cena) wyglądają w tekście jak 2 450,00. Nie da się tego
    // rozstrzygnąć, więc cena jest pokazana jako niepotwierdzona, a nie jako pewna.
    const row = 'Licencja 2 450,00 900,00 PLN';
    const result = amountsFor(row, [
      { value: 450, currency: 'PLN', quote: row },
      { value: 900, currency: 'PLN', quote: row },
    ]);
    expect(result.amounts.map((a) => [a.value, a.verified])).toEqual([
      [450, false],
      [900, true],
    ]);
  });

  it.each([
    ['od września 2021 r. nowe stawki', '2021-09-01'],
    ['od połowy maja 2024 r.', '2024-05-15'],
  ])('pomija dzień dopisany przez model do zapisu "%s"', (text, date) => {
    const result = build(
      { amounts: [], dates: [{ date, quote: text, context: 'Termin', sourcePage: 1 }], date: null },
      [{ ...pages[0], text }],
    );
    expect(result.dates).toEqual([]);
  });

  it('data w nieznanym języku zostaje, gdy cytat ma jej dzień i rok', () => {
    const text = 'Lieferung am 15 Juli 2022 vereinbart';
    const result = build(
      {
        amounts: [],
        dates: [{ date: '2022-07-15', quote: text, context: 'Dostawa', sourcePage: 1 }],
        date: null,
      },
      [{ ...pages[0], text }],
    );
    expect(result.dates.map((d) => [d.date, d.verified])).toEqual([['2022-07-15', false]]);
  });
});

describe('Wyraźnie krótka lista dat', () => {
  const text = Array.from({ length: 12 }, (_, i) => `Spotkanie ${i + 1}.02.2025 r.`).join(' ');
  const dateOf = (day: number) => ({
    date: `2025-02-${String(day).padStart(2, '0')}`,
    quote: `Spotkanie ${day}.02.2025 r.`,
    context: 'spotkanie',
    sourcePage: 1,
  });
  const sparse = (days: number[]) =>
    build({ amounts: [], dates: days.map(dateOf), date: null }, [
      { ...pages[0], text },
    ]).findings.some((finding) => finding.type === 'dates_sparse');

  it('mówi o tym, gdy w treści jest ponad dwa razy więcej dat niż w wyniku', () => {
    expect(sparse([1, 2, 3])).toBe(true);
  });

  it('milczy, gdy model wypisał większość dat', () => {
    expect(sparse([1, 2, 3, 4, 5, 6, 7])).toBe(false);
  });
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

  it('gdy model inaczej odmienił skrajne słowo cytatu, potwierdza i pokazuje dosłowną resztę', () => {
    const amounts = [
      { ...response.amounts[0], quote: 'Wynagrodzeniem 148 200,00 zł netto' },
      { ...response.amounts[1], quote: 'Abonamentu 9 400,00 PLN netto' },
    ];
    const result = build({ amounts });
    expect(result.amounts.map((amount) => [amount.quote, amount.verified])).toEqual([
      ['148 200,00 zł netto', true],
      ['9 400,00 PLN netto', true],
    ]);
  });

  it('nie skraca cytatu o słowo, którego w dokumencie nie ma: podstawę, przeczenie, liczbę', () => {
    const quotes = [
      'Abonament 9 400,00 PLN brutto', // dokument mówi "netto"
      'nie Abonament 9 400,00 PLN netto', // dopisane przeczenie
      'Abonament 9 400,00 PLN netto 15', // dopisana liczba
    ];
    for (const quote of quotes) {
      expect(oneAmount({ ...response.amounts[1], quote })).toMatchObject({
        verified: false,
        quote: '',
      });
    }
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
      { page: 4, text: '', source: 'text', check: 'empty', hiddenLines: 0, numberDiff: null },
    ];
    const analysis = build({}, mixed);
    const pagesOf = (type: string) => analysis.findings.find((item) => item.type === type)?.pages;
    expect(pagesOf('ocr_failed')).toEqual([1]);
    expect(pagesOf('not_compared')).toEqual([2]);
    expect(pagesOf('unreadable_pages')).toEqual([3]); // strona 4 jest pusta, a nie nieodczytana
    expect(analysis.meta).toMatchObject({ mode: 'selective', pagesOcrFailed: [1] });
    expect(analysis.meta.pagesCompared).toEqual([4]);
  });

  describe('strona bez tekstu, na której OCR nie oddał treści', () => {
    const blankish = (check: MergedPage['check']): MergedPage => ({
      page: 3,
      text: '',
      source: 'text',
      check,
      hiddenLines: 0,
      numberDiff: null,
    });
    const unreadable = (check: MergedPage['check']) =>
      build({}, [...pages, blankish(check)]).findings.find(
        (item) => item.type === 'unreadable_pages',
      );

    it('ucięta odpowiedź OCR nie jest porównaniem: strona jest nieodczytana', () => {
      const analysis = build({}, [...pages, blankish('incomplete')]);
      expect(analysis.meta).toMatchObject({
        mode: 'selective',
        pagesCompared: [1, 2],
        pagesUnreadable: [3],
      });
      expect(unreadable('incomplete')?.description).toContain('ucięta');
    });

    it('pusta odpowiedź OCR przy niepustym obrazie nie jest pustą stroną', () => {
      expect(unreadable('unconfirmed')?.pages).toEqual([3]);
      expect(unreadable('unconfirmed')?.description).toContain('nie potwierdziła');
    });

    it('awaria OCR podaje przyczynę i radę ponowienia', () => {
      expect(unreadable('failed')?.description).toContain('nie odpowiedziała');
      expect(unreadable('failed')?.description).toContain('Uruchom analizę ponownie');
    });

    it('strona bez tekstu poza limitem OCR nie dostaje rady ponowienia', () => {
      expect(unreadable('skipped')?.description).toContain('limicie');
      expect(unreadable('skipped')?.description).not.toContain('Uruchom analizę ponownie');
    });

    it('naprawdę pusta strona nie budzi ostrzeżenia i liczy się jako sprawdzona', () => {
      const analysis = build({}, [...pages, blankish('empty')]);
      expect(unreadable('empty')).toBeUndefined();
      expect(analysis.meta).toMatchObject({ mode: 'full', pagesCompared: [1, 2, 3] });
    });
  });

  it('strona z tekstem i kłopotem OCR ma w ostrzeżeniu przyczynę tego kłopotu', () => {
    const analysis = build({}, [
      { ...pages[0], check: 'incomplete' },
      { ...pages[1], source: 'text', check: 'unconfirmed' },
    ]);
    const finding = analysis.findings.find((item) => item.type === 'ocr_failed');
    expect(finding?.pages).toEqual([1, 2]);
    expect(finding?.description).toContain('ucięta (strona 1)');
    expect(finding?.description).toContain('nie zwróciła treści, choć plik ma tu tekst (strona 2)');
    expect(analysis.meta.pagesOcrFailed).toEqual([1, 2]);
  });

  it('eksport podaje stan każdej strony z osobna', () => {
    const analysis = build({}, [
      pages[0],
      { ...pages[1], check: 'compared' },
      { page: 3, text: '', source: 'text', check: 'incomplete', hiddenLines: 0, numberDiff: null },
      {
        page: 4,
        text: 'Tekst z pliku.',
        source: 'text',
        check: 'skipped',
        hiddenLines: 0,
        numberDiff: null,
      },
    ]);
    expect(analysis.meta.pageChecks).toEqual([
      { page: 1, source: 'text', check: 'compared' },
      { page: 2, source: 'image', check: 'compared' },
      { page: 3, source: 'none', check: 'incomplete' },
      { page: 4, source: 'text', check: 'skipped' },
    ]);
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

  it('tę samą parę miejsc wskazaną dwa razy innymi cytatami pokazuje raz', () => {
    const analysis = build({
      discrepancies: [
        conflict,
        {
          ...conflict,
          description: 'Ta sama różnica opisana drugi raz.',
          sources: [
            { page: 1, quote: '148 200,00 zł netto' },
            { page: 2, quote: 'stanowisk: 12' },
          ],
        },
      ],
    });
    expect(analysis.discrepancies).toHaveLength(1);
    expect(analysis.discrepancies[0].description).toBe('Dwie różne liczby stanowisk.');
    // Powtórzenie nie jest pozycją odrzuconą: nie trafia do uwagi o niepotwierdzonych.
    expect(types(analysis)).not.toContain('omitted_discrepancies');
  });

  describe('dwie różne rozbieżności w tych samych zdaniach', () => {
    const doc = [
      pageWith(1, 'Opłata 260 PLN, odbiór 14 marca 2027 r.'),
      pageWith(2, 'Opłata 310 PLN, odbiór 19 marca 2027 r.'),
    ];
    const fee = {
      kind: 'conflict' as const,
      subject: 'Opłata',
      description: 'Dwie różne opłaty.',
      sources: doc.map(({ page, text }) => ({ page, quote: text })),
    };
    const pickup = {
      kind: 'conflict' as const,
      subject: 'Odbiór',
      description: 'Dwa różne dni odbioru.',
      sources: doc.map(({ page, text }) => ({ page, quote: text.slice(text.indexOf('odbiór')) })),
    };

    it.each([
      ['opłata, potem odbiór', [fee, pickup]],
      ['odbiór, potem opłata', [pickup, fee]],
    ])('zostają obie, kolejność: %s', (_, discrepancies) => {
      const analysis = build({ discrepancies }, doc);
      expect(analysis.discrepancies.map((item) => item.subject).sort()).toEqual([
        'Odbiór',
        'Opłata',
      ]);
    });

    it('dłuższy cytat z dodatkową liczbą po jednej stronie to nadal ta sama różnica', () => {
      const longer = [
        pageWith(1, 'W pakiecie Bazowym zamówiono 41 licencji dla biura.'),
        pageWith(2, 'W pakiecie Bazowym dla biura na cały rok 2027 zamówiono 47 licencji.'),
      ];
      const licences = (first: string, second: string) => ({
        kind: 'conflict' as const,
        subject: 'Licencje',
        description: `${first} / ${second}`,
        sources: [
          { page: 1, quote: first },
          { page: 2, quote: second },
        ],
      });
      const analysis = build(
        {
          discrepancies: [
            licences('zamówiono 41 licencji dla biura', 'zamówiono 47 licencji'),
            licences('W pakiecie Bazowym zamówiono 41 licencji', 'na cały rok 2027 zamówiono 47'),
          ],
        },
        longer,
      );
      expect(analysis.discrepancies).toHaveLength(1);
    });

    it('ta sama różnica podana dwa razy innym wycinkiem zdania nadal liczy się raz', () => {
      const again = {
        ...pickup,
        description: 'Powtórzenie.',
        sources: doc.map(({ page, text }) => ({ page, quote: text.slice(text.indexOf('PLN')) })),
      };
      const analysis = build({ discrepancies: [fee, pickup, again] }, doc);
      expect(analysis.discrepancies.map((item) => item.description).sort()).toEqual([
        'Dwa różne dni odbioru.',
        'Dwie różne opłaty.',
      ]);
    });
  });

  it('spór o słowa bez liczb: powtórzeniem są tylko dokładnie te same miejsca', () => {
    const doc = [
      pageWith(1, 'Sąd właściwy: Gdańsk, język umowy: polski.'),
      pageWith(2, 'Sąd właściwy: Lublin, język umowy: angielski.'),
    ];
    const court = {
      kind: 'conflict' as const,
      subject: 'Sąd',
      description: 'Dwa różne sądy.',
      sources: doc.map(({ page, text }) => ({ page, quote: text })),
    };
    const language = {
      kind: 'conflict' as const,
      subject: 'Język',
      description: 'Dwa różne języki.',
      sources: doc.map(({ page, text }) => ({ page, quote: text.slice(text.indexOf('język')) })),
    };
    const subjects = (discrepancies: Array<typeof court>) =>
      build({ discrepancies }, doc).discrepancies.map((item) => item.subject);
    expect(subjects([court, language]).sort()).toEqual(['Język', 'Sąd']);
    expect(subjects([court, { ...court, description: 'Jeszcze raz.' }])).toEqual(['Sąd']);
  });

  it('zachowuje w wyniku wszystkie potwierdzone rozbieżności, także ponad osiem', () => {
    const doc = [
      pageWith(
        1,
        Array.from({ length: 9 }, (_, index) => `Pakiet ${index + 1}: 1${index}0 sztuk.`).join(
          '\n',
        ),
      ),
      pageWith(
        2,
        Array.from({ length: 9 }, (_, index) => `Pakiet ${index + 1}: 2${index}0 sztuk.`).join(
          '\n',
        ),
      ),
    ];
    const many = Array.from({ length: 9 }, (_, index) => ({
      ...conflict,
      description: `Różnica numer ${index + 1}.`,
      sources: [
        { page: 1, quote: `Pakiet ${index + 1}: 1${index}0 sztuk` },
        { page: 2, quote: `Pakiet ${index + 1}: 2${index}0 sztuk` },
      ],
    }));
    const analysis = build({ discrepancies: many }, doc);
    expect(analysis.discrepancies).toHaveLength(9);
    expect(analysis.discrepancies.map((item) => item.id)).toEqual(
      many.map((_, index) => `r${index + 1}`),
    );
    expect(types(analysis)).not.toContain('more_discrepancies');
  });

  it('bez rozbieżności zwraca pustą listę', () => {
    expect(build().discrepancies).toEqual([]);
  });
});

/** Strona z samym tekstem, porównana z obrazem. */
const pageWith = (page: number, text: string): MergedPage => ({
  page,
  text,
  source: 'text',
  check: 'compared',
  hiddenLines: 0,
  numberDiff: null,
});

describe('buildAnalysis: opis pozycji a treść dokumentu', () => {
  const rates = [
    pageWith(
      1,
      'Opłata wynosi 400,00 zł netto do dnia 30 czerwca 2025 r., a od dnia 1 lipca 2025 r.\n' +
        'w wysokości 450,00 zł netto (553,50 zł brutto).',
    ),
  ];
  const bothDates = 'do dnia 30 czerwca 2025 r., a od dnia 1 lipca 2025 r.';
  const dateWith = (context: string) =>
    build(
      { amounts: [], dates: [{ quote: bothDates, date: '2025-06-30', context, sourcePage: 1 }] },
      rates,
    );
  const amountWith = (quote: string, value: number, context: string) =>
    build(
      { amounts: [{ quote, value, currency: 'PLN', context, sourcePage: 1 }], dates: [] },
      rates,
    ).amounts[0];

  it('potwierdza datę, ale zgłasza opis, który przypisuje jej kwotę z innej części zdania', () => {
    const analysis = dateWith('koniec obowiązywania stawki 450,00 zł');
    expect(analysis.dates[0]).toMatchObject({ verified: true });
    expect(analysis.dates[0].contextIssue).toContain('450');
    expect(types(analysis)).toContain('context_review');
    expect(types(analysis)).not.toContain('unverified_values');
  });

  it('nie zgłasza opisu zgodnego z częścią zdania, w której stoi data', () => {
    expect(dateWith('koniec obowiązywania stawki 400,00 zł').dates[0].contextIssue).toBeNull();
    expect(dateWith('koniec starej stawki').dates[0].contextIssue).toBeNull();
  });

  it('zgłasza opis kwoty z cudzą datą albo z inną podstawą niż w dokumencie', () => {
    expect(amountWith('400,00 zł netto', 400, 'opłata od 1 lipca 2025 r.').contextIssue).toContain(
      '1 lipca 2025',
    );
    expect(amountWith('400,00 zł netto', 400, 'opłata brutto').contextIssue).toContain('netto');
    expect(amountWith('553,50 zł brutto', 553.5, 'opłata brutto').contextIssue).toBeNull();
    expect(amountWith('450,00 zł netto', 450, 'opłata netto od 1.07.2025').contextIssue).toBeNull();
  });

  it('przyjmuje opis, który przywołuje coś, co dokument łączy z tą wartością w innym miejscu', () => {
    const twoPlaces = [
      pageWith(1, 'Opłata miesięczna: 400,00 zł netto.'),
      pageWith(2, 'Aneks. Opłata 400,00 zł netto obowiązuje do dnia 30 czerwca 2025 r.'),
    ];
    const amount = build(
      {
        amounts: [
          {
            quote: 'Opłata miesięczna: 400,00 zł netto',
            value: 400,
            currency: 'PLN',
            context: 'opłata netto, do 30.06.2025',
            sourcePage: 1,
          },
        ],
        dates: [],
      },
      twoPlaces,
    ).amounts[0];
    expect(amount).toMatchObject({ verified: true, contextIssue: null });
  });

  it('nie ocenia opisu pozycji, której wartość nie jest potwierdzona', () => {
    const amount = amountWith('zmyślony cytat', 400, 'opłata 999 999 zł brutto');
    expect(amount).toMatchObject({ verified: false, contextIssue: null });
  });
});

describe('buildAnalysis: waluta przy liczbie', () => {
  const twoCurrencies = [pageWith(1, 'Koszty roczne: Serwer 730 USD, wsparcie 4 100 EUR.')];
  const check = (value: number, currency: string) =>
    build(
      {
        amounts: [
          {
            quote: 'Serwer 730 USD, wsparcie 4 100 EUR',
            value,
            currency,
            context: 'koszt roczny',
            sourcePage: 1,
          },
        ],
        dates: [],
      },
      twoCurrencies,
    );

  it('w cytacie z dwiema walutami potwierdza tylko walutę stojącą przy liczbie', () => {
    expect(check(730, 'USD').amounts[0].verified).toBe(true);
    expect(check(4100, 'EUR').amounts[0].verified).toBe(true);
    expect(check(730, 'EUR').amounts[0].verified).toBe(false);
    expect(check(4100, 'USD').amounts[0].verified).toBe(false);
    expect(types(check(730, 'EUR'))).toContain('unverified_values');
  });
});

describe('buildAnalysis: niezależne miejsca i waga rozbieżności', () => {
  const doc = [
    pageWith(
      1,
      'Abonament w wysokości 500,00 zł netto miesięcznie.\nLiczba stanowisk: 12.\nLimit: 80 godzin.',
    ),
    pageWith(
      2,
      'Aneks: abonament 615,00 zł brutto. Liczba stanowisk: 14. Abonament 500,00 zł brutto.',
    ),
  ];
  const item = (
    kind: 'conflict' | 'amendment',
    first: [number, string],
    second: [number, string],
  ) => ({
    kind,
    subject: 'badana rzecz',
    description: 'Opis różnicy.',
    sources: [
      { page: first[0], quote: first[1] },
      { page: second[0], quote: second[1] },
    ],
  });
  const result = (...discrepancies: ReturnType<typeof item>[]) =>
    build({ amounts: [], dates: [], discrepancies }, doc);

  it('odrzuca dwa cytaty wycięte z tego samego miejsca', () => {
    const analysis = result(
      item('conflict', [1, '500,00 zł netto'], [1, 'wysokości 500,00 zł netto']),
    );
    expect(analysis.discrepancies).toEqual([]);
    expect(analysis.meta.consistencyCheck?.rejected).toBe(1);
    expect(types(analysis)).toContain('omitted_discrepancies');
  });

  it('przyjmuje dwa różne miejsca na tej samej stronie', () => {
    const analysis = result(item('conflict', [1, 'Liczba stanowisk: 12'], [1, 'Limit: 80 godzin']));
    expect(analysis.discrepancies).toHaveLength(1);
  });

  it('odrzuca sprzeczność między różnymi kwotami netto i brutto, ale zostawia tę samą kwotę nazwaną raz netto, raz brutto', () => {
    expect(
      result(item('conflict', [1, '500,00 zł netto'], [2, 'abonament 615,00 zł brutto']))
        .discrepancies,
    ).toEqual([]);
    expect(
      result(item('conflict', [1, '500,00 zł netto'], [2, 'Abonament 500,00 zł brutto']))
        .discrepancies,
    ).toHaveLength(1);
  });

  it('nadaje wagę i status według rodzaju, a najważniejsze pozycje ustawia pierwsze', () => {
    const analysis = result(
      item('amendment', [1, '500,00 zł netto'], [2, 'abonament 615,00 zł brutto']),
      item('conflict', [1, 'Liczba stanowisk: 12'], [2, 'Liczba stanowisk: 14']),
    );
    expect(
      analysis.discrepancies.map(({ id, kind, severity, status, subject }) => [
        id,
        kind,
        severity,
        status,
        subject,
      ]),
    ).toEqual([
      ['r1', 'conflict', 'high', 'needs_review', 'badana rzecz'],
      ['r2', 'amendment', 'info', 'information', 'badana rzecz'],
    ]);
  });

  it('łączy rozbieżność z kwotami, których cytaty leżą w tych samych miejscach', () => {
    const analysis = build(
      {
        amounts: [
          {
            quote: 'Abonament w wysokości 500,00 zł netto',
            value: 500,
            currency: 'PLN',
            context: 'abonament',
            sourcePage: 1,
          },
          {
            quote: 'Aneks: abonament 615,00 zł brutto',
            value: 615,
            currency: 'PLN',
            context: 'abonament po aneksie',
            sourcePage: 2,
          },
          {
            quote: 'Abonament 500,00 zł brutto',
            value: 500,
            currency: 'PLN',
            context: 'inne miejsce',
            sourcePage: 2,
          },
        ],
        dates: [],
        discrepancies: [
          item('amendment', [1, '500,00 zł netto'], [2, 'abonament 615,00 zł brutto']),
        ],
      },
      doc,
    );
    expect(analysis.amounts.map((amount) => amount.id)).toEqual(['a1', 'a2', 'a3']);
    expect(analysis.discrepancies[0].related).toEqual(['a1', 'a2']);
  });
});

describe('buildAnalysis: termin z reguły i termin podany datą', () => {
  const doc = [
    pageWith(
      1,
      'Umowa zawarta 15.05.2025 r.\nZaliczka jest płatna w terminie 10 dni od dnia zawarcia umowy.',
    ),
    pageWith(2, 'Faktura zaliczkowa.\nTermin płatności: 30.05.2025'),
  ];
  const deadline = {
    ruleQuote: 'w terminie 10 dni od dnia zawarcia umowy',
    rulePage: 1,
    amount: 10,
    unit: 'day' as const,
    startEvent: 'zawarcie umowy',
    startDate: '2025-05-15',
    startQuote: 'Umowa zawarta 15.05.2025 r.',
    startPage: 1,
    statedDate: '2025-05-30',
    statedQuote: 'Termin płatności: 30.05.2025',
    statedPage: 2,
  };
  const withDeadlines = (
    deadlines: ModelResponse['deadlines'],
    more: Partial<ModelResponse> = {},
  ) => build({ amounts: [], dates: [], discrepancies: [], deadlines, ...more }, doc);

  it('liczy termin z reguły i zgłasza różnicę z trzema źródłami oraz osobnym wyliczeniem', () => {
    const analysis = withDeadlines([deadline]);
    expect(analysis.discrepancies).toHaveLength(1);
    expect(analysis.discrepancies[0]).toMatchObject({
      kind: 'deadline',
      severity: 'high',
      status: 'needs_review',
      calculation: { result: '2025-05-25' },
    });
    expect(analysis.discrepancies[0].sources.map((source) => source.page)).toEqual([1, 1, 2]);
    expect(analysis.discrepancies[0].calculation?.basis).toContain('10 dni');
    // Wyliczony dzień nie jest treścią dokumentu: nie trafia na listę dat ani do opisu.
    expect(analysis.dates).toEqual([]);
    expect(analysis.discrepancies[0].description).not.toMatch(/\d/);
  });

  it('nie zależy od oceny pary przez model: wystarczy lista terminów', () => {
    // Pytanie o pary nie zgłosiło niczego (np. oceniło parę jako "same"), a różnica i tak jest.
    expect(withDeadlines([deadline], { discrepancies: [] }).discrepancies[0].kind).toBe('deadline');
  });

  it('nie zgłasza terminu zgodnego z datą, ale liczy go jako sprawdzony', () => {
    const agreeing = [pageWith(1, doc[0].text), pageWith(2, 'Termin płatności: 25.05.2025')];
    const analysis = build(
      {
        amounts: [],
        dates: [],
        discrepancies: [],
        deadlines: [
          { ...deadline, statedDate: '2025-05-25', statedQuote: 'Termin płatności: 25.05.2025' },
        ],
      },
      agreeing,
    );
    expect(analysis.discrepancies).toEqual([]);
    expect(analysis.meta.consistencyCheck).toMatchObject({ deadlinesCompared: 1, rejected: 0 });
  });

  it('pomija termin, którego nie da się udowodnić cytatami albo policzyć', () => {
    const analysis = withDeadlines([
      { ...deadline, amount: 15 }, // w cytacie reguły nie ma liczby 15
      { ...deadline, startDate: '2025-05-16' }, // cytat nie zawiera tej daty
      { ...deadline, ruleQuote: deadline.statedQuote, rulePage: 2 }, // reguła i data to jedno miejsce
      { ...deadline, statedQuote: 'Termin płatności: 31.05.2025' }, // cytatu nie ma w dokumencie
      { ...deadline, unit: 'business_day' as const }, // dni roboczych nie liczymy
    ]);
    expect(analysis.discrepancies).toEqual([]);
    expect(analysis.meta.consistencyCheck).toMatchObject({ deadlinesCompared: 0, rejected: 5 });
  });

  it('ten sam termin podany dwa razy daje jedną pozycję', () => {
    const again = { ...deadline, startQuote: 'zawarta 15.05.2025' };
    expect(withDeadlines([deadline, again]).discrepancies).toHaveLength(1);
  });

  it('gdy tę samą parę zgłosiły oba pytania, zostaje jedna pozycja z wyliczeniem', () => {
    const conflict = {
      kind: 'conflict' as const,
      description: 'Dwa różne terminy zapłaty.',
      sources: [
        { page: 1, quote: 'w terminie 10 dni od dnia zawarcia umowy' },
        { page: 2, quote: 'Termin płatności: 30.05.2025' },
      ],
    };
    const analysis = withDeadlines([deadline], { discrepancies: [conflict] });
    expect(analysis.discrepancies.map((item) => item.kind)).toEqual(['deadline']);
    expect(analysis.meta.consistencyCheck?.rejected).toBe(0);
  });

  it('termin powtórzony jako sprzeczność dwóch dat też zostaje jedną pozycją', () => {
    const conflict = {
      kind: 'conflict' as const,
      description: 'Data zawarcia i termin zapłaty nie zgadzają się z regułą.',
      sources: [
        { page: 1, quote: 'Umowa zawarta 15.05.2025 r.' },
        { page: 2, quote: 'Termin płatności: 30.05.2025' },
      ],
    };
    const analysis = withDeadlines([deadline], { discrepancies: [conflict] });
    expect(analysis.discrepancies.map((item) => item.kind)).toEqual(['deadline']);
  });

  it('termin powtórzony opisem, ale z cytatem innej daty, nie jest drugą rozbieżnością', () => {
    const pagesWithIssue = [
      pageWith(
        1,
        'Umowa zawarta 15.05.2025 r.\nZaliczka jest płatna w terminie 10 dni od dnia zawarcia umowy.',
      ),
      pageWith(
        2,
        'Faktura zaliczkowa.\nData wystawienia: 17.05.2025\nTermin płatności: 30.05.2025',
      ),
    ];
    const restated = {
      kind: 'conflict' as const,
      description: 'Umowa daje 10 dni od zawarcia, a faktura ma termin płatności 30.05.2025.',
      sources: [
        { page: 1, quote: 'w terminie 10 dni od dnia zawarcia umowy' },
        { page: 2, quote: 'Data wystawienia: 17.05.2025' },
      ],
    };
    const run = (discrepancies: (typeof restated)[]) =>
      build({ amounts: [], dates: [], deadlines: [deadline], discrepancies }, pagesWithIssue);
    const analysis = run([restated]);
    expect(analysis.discrepancies.map((item) => item.kind)).toEqual(['deadline']);
    // Brak właściwego cytatu widać w zakresie kontroli: para liczy się jako niesprawdzona.
    expect(analysis.meta.consistencyCheck).toMatchObject({ pairsCompared: 0, pairsIncomplete: 1 });
    // Opis o innej dacie (tej z cytatu) to osobna sprawa i zostaje.
    const other = { ...restated, description: 'Fakturę wystawiono 17.05.2025, po terminie.' };
    expect(
      run([other])
        .discrepancies.map((item) => item.kind)
        .sort(),
    ).toEqual(['conflict', 'deadline']);
    // Bez żadnej daty w opisie nie ma dowodu, że to ten sam termin: pozycja też zostaje.
    const vague = { ...restated, description: 'Terminy zapłaty zaliczki nie zgadzają się.' };
    expect(run([vague]).discrepancies).toHaveLength(2);
  });

  it('termin powtórzony opisem z kilkoma datami i cytatem innej reguły też nie jest drugą', () => {
    const pagesWithRules = [
      pageWith(
        1,
        'Umowa zawarta 15.05.2025 r.\nZaliczka 20 procent jest płatna w terminie 10 dni od dnia zawarcia umowy.\nPozostałe faktury są płatne w terminie 10 dni od doręczenia.',
      ),
      pageWith(2, 'Faktura zaliczkowa.\nZaliczka 35 procent.\nTermin płatności: 30.05.2025'),
    ];
    const restated = {
      kind: 'conflict' as const,
      description:
        'Zaliczka ma być zapłacona 10 dni od zawarcia (15.05.2025), a faktura wystawiona 17.05.2025 podaje termin 30.05.2025.',
      sources: [
        { page: 1, quote: 'Zaliczka 20 procent jest płatna w terminie 10 dni' },
        { page: 1, quote: 'Pozostałe faktury są płatne w terminie 10 dni od doręczenia' },
      ],
    };
    const run = (discrepancies: (typeof restated)[]) =>
      build({ amounts: [], dates: [], deadlines: [deadline], discrepancies }, pagesWithRules);
    expect(run([restated]).discrepancies.map((item) => item.kind)).toEqual(['deadline']);
    // Własna para różnych wartości (dwie wysokości zaliczki) to osobna sprawa, nawet gdy opis
    // wspomina datę terminu.
    const share = {
      ...restated,
      description: 'Zaliczka 20 procent w umowie, a 35 procent na fakturze z terminem 30.05.2025.',
      sources: [restated.sources[0], { page: 2, quote: 'Zaliczka 35 procent' }],
    };
    expect(
      run([share])
        .discrepancies.map((item) => item.kind)
        .sort(),
    ).toEqual(['conflict', 'deadline']);
  });

  it('inna różnica w zdaniach terminu zostaje osobną pozycją', () => {
    const pagesWithShare = [
      pageWith(
        1,
        'Umowa zawarta 15.05.2025 r.\nZaliczka 20 procent jest płatna w terminie 10 dni od dnia zawarcia umowy.',
      ),
      pageWith(2, 'Faktura zaliczkowa.\nZaliczka 35 procent. Termin płatności: 30.05.2025'),
    ];
    const share = {
      kind: 'conflict' as const,
      description: 'Dwie różne wysokości zaliczki.',
      sources: [
        {
          page: 1,
          quote: 'Zaliczka 20 procent jest płatna w terminie 10 dni od dnia zawarcia umowy',
        },
        { page: 2, quote: 'Zaliczka 35 procent. Termin płatności: 30.05.2025' },
      ],
    };
    const analysis = build(
      { amounts: [], dates: [], deadlines: [deadline], discrepancies: [share] },
      pagesWithShare,
    );
    expect(analysis.discrepancies.map((item) => item.kind).sort()).toEqual([
      'conflict',
      'deadline',
    ]);
    // Ten sam termin podany jeszcze raz cytatem, który przy okazji obejmuje procent zaliczki.
    const sameDeadline = {
      ...share,
      sources: [
        { page: 1, quote: 'Zaliczka 20 procent jest płatna w terminie 10 dni' },
        { page: 2, quote: 'Termin płatności: 30.05.2025' },
      ],
    };
    const repeated = build(
      { amounts: [], dates: [], deadlines: [deadline], discrepancies: [sameDeadline] },
      pagesWithShare,
    );
    expect(repeated.discrepancies.map((item) => item.kind)).toEqual(['deadline']);
  });
});

describe('buildAnalysis: zakres kontroli i jawność pominięć', () => {
  const asked = (
    consistency: NonNullable<ModelResponse['consistency']>,
    more: Partial<ModelResponse> = {},
  ) => build({ discrepancies: [], deadlines: [], consistency, ...more });
  const full = { parts: 1, pairsAnswered: 1, deadlinesAnswered: 1, timedOut: false, pairs: 7 };

  it('pełna kontrola: status "completed" z liczbą porównanych par i bez ostrzeżenia', () => {
    const analysis = asked(full);
    expect(analysis.meta.consistencyCheck).toMatchObject({
      status: 'completed',
      pairsCompared: 7,
      pairsIncomplete: 0,
    });
    // Pary, w których model pominął cytat, są policzone osobno, a nie po cichu zgubione.
    const withGaps = asked({ ...full, incompletePairs: 3 });
    expect(withGaps.meta.consistencyCheck).toMatchObject({ pairsCompared: 7, pairsIncomplete: 3 });
    expect(types(analysis)).not.toContain('discrepancies_not_checked');
    expect(types(analysis)).not.toContain('discrepancies_partial');
  });

  it('rozróżnia przekroczenie czasu, błąd i kontrolę częściową', () => {
    const none = { ...full, pairsAnswered: 0, deadlinesAnswered: 0, pairs: 0 };
    const timeout = asked({ ...none, timedOut: true }, { discrepancies: null, deadlines: null });
    expect(timeout.meta.consistencyCheck?.status).toBe('timeout');
    expect(
      timeout.findings.find((item) => item.type === 'discrepancies_not_checked')?.description,
    ).toContain('nie zdążył');
    const skipped = asked(none, { discrepancies: null, deadlines: null });
    expect(skipped.meta.consistencyCheck?.status).toBe('skipped');
    expect(types(skipped)).toContain('discrepancies_not_checked');
    const partial = asked({ ...full, deadlinesAnswered: 0 }, { deadlines: null });
    expect(partial.meta.consistencyCheck?.status).toBe('partial');
    expect(types(partial)).toContain('discrepancies_partial');
  });

  it('długi dokument sprawdzany fragmentami ma najwyżej status "partial"', () => {
    const analysis = asked({ ...full, parts: 3, pairsAnswered: 3, deadlinesAnswered: 3 });
    expect(analysis.meta.consistencyCheck).toMatchObject({ status: 'partial', parts: 3 });
    expect(
      analysis.findings.find((item) => item.type === 'discrepancies_partial')?.description,
    ).toContain('3 fragmentach');
  });

  it('odpowiedź starszego serwera bez pola "consistency" nie udaje pełnej kontroli', () => {
    expect(build({ discrepancies: [] }).meta.consistencyCheck?.status).toBe('partial');
    expect(build().meta.consistencyCheck?.status).toBe('skipped');
  });

  it('oddziela powtórzenia od wartości odrzuconych i mówi o pozycjach niepełnych', () => {
    const analysis = build({
      amounts: [
        response.amounts[0],
        response.amounts[0], // dokładne powtórzenie
        { ...response.amounts[1], value: 777_777, quote: 'kwoty nie ma w dokumencie' },
      ],
      incompleteItems: 2,
    });
    expect(analysis.meta.omitted).toEqual({
      notInDocument: 1,
      notMoney: 0,
      incomplete: 2,
      duplicates: 1,
    });
    expect(analysis.findings.find((item) => item.type === 'omitted_values')?.description).toContain(
      ': 1.',
    );
    expect(
      analysis.findings.find((item) => item.type === 'incomplete_items')?.description,
    ).toContain(': 2.');
  });

  it('ostrzega, gdy model nie podał żadnej daty, a w dokumencie daty są', () => {
    const dated = [
      pageWith(1, 'Zawarto 15.05.2025. Start 01.06.2025. Koniec 31.12.2025. Cena 100,00 zł.'),
    ];
    expect(types(build({ amounts: [], dates: [] }, dated))).toContain('dates_missing');
    expect(types(build({ amounts: [], dates: [] }))).not.toContain('dates_missing');
    expect(types(build({}, dated))).not.toContain('dates_missing');
  });

  it('informuje, gdy lista kwot osiągnęła limit długości', () => {
    const amounts = Array.from({ length: 35 }, () => response.amounts[0]);
    expect(types(asked(full, { amounts }))).toContain('list_limit');
    expect(types(asked(full))).not.toContain('list_limit');
  });

  it('otwiera wynik zapisany przed dodaniem nowych pól', () => {
    const { meta, ...rest } = build({ discrepancies: [] });
    const { consistencyCheck, omitted, ...oldMeta } = meta;
    const old = {
      ...rest,
      meta: oldMeta,
      amounts: rest.amounts.map(({ value, currency, context, quote, sourcePage }) => ({
        value,
        currency,
        context,
        quote,
        sourcePage,
        sourceType: 'text',
        verified: true,
      })),
      discrepancies: [
        {
          kind: 'conflict',
          description: 'Stary wpis.',
          sources: [
            { page: 1, quote: 'a' },
            { page: 2, quote: 'b' },
          ],
        },
      ],
    };
    expect(consistencyCheck && omitted && rest.amounts[0].id).toBeTruthy();
    const opened = AnalysisSchema.parse(old);
    expect(opened.amounts[0]).toMatchObject({ id: '', contextIssue: null });
    expect(opened.discrepancies[0]).toMatchObject({
      severity: 'info',
      related: [],
      calculation: null,
    });
  });
});

describe('buildAnalysis: zwykłe powiązania (ten sam zapis w dwóch miejscach)', () => {
  // Wymyślony dokument: opłata za hosting podana w umowie i powtórzona w załączniku.
  const linked: MergedPage[] = [
    {
      page: 1,
      text: 'Opłata za hosting w maju 2031 r. wynosi 640 USD netto.\nOpłata za wsparcie w maju 2031 r. wynosi 640 USD netto.\nKaucja 2 000,00 zł netto płatna do 10.05.2031.',
      source: 'text',
      check: 'compared',
      hiddenLines: 0,
      numberDiff: null,
    },
    {
      page: 2,
      text: 'Załącznik. Hosting w maju 2031 r.: 640 USD netto.\nKaucja 2 460,00 zł brutto płatna do 12.05.2031.\nHosting w czerwcu 2031 r.: 700 USD netto.',
      source: 'text',
      check: 'compared',
      hiddenLines: 0,
      numberDiff: null,
    },
  ];
  const amounts = [
    {
      quote: 'Opłata za hosting w maju 2031 r. wynosi 640 USD netto',
      value: 640,
      currency: 'USD',
      context: 'hosting w maju',
      sourcePage: 1,
    },
    {
      quote: 'Hosting w maju 2031 r.: 640 USD netto',
      value: 640,
      currency: 'USD',
      context: 'hosting w maju, załącznik',
      sourcePage: 2,
    },
    {
      quote: 'Opłata za wsparcie w maju 2031 r. wynosi 640 USD netto',
      value: 640,
      currency: 'USD',
      context: 'wsparcie w maju',
      sourcePage: 1,
    },
  ];
  const hosting = {
    subject: 'opłata za hosting w maju 2031 r.',
    sources: [
      { page: 1, quote: 'Opłata za hosting w maju 2031 r. wynosi 640 USD netto' },
      { page: 2, quote: 'Hosting w maju 2031 r.: 640 USD netto' },
    ],
  };
  const withRelations = (
    relations: ModelResponse['relations'],
    extra: Partial<ModelResponse> = {},
  ) => build({ amounts, dates: [], relations, ...extra }, linked);

  it('łączy dwa miejsca z tą samą wartością i odsyła do obu kwot, poza licznikiem rozbieżności', () => {
    const analysis = withRelations([hosting]);
    expect(analysis.relations).toEqual([
      {
        id: 'p1',
        subject: 'opłata za hosting w maju 2031 r.',
        sources: [
          { page: 1, quote: 'Opłata za hosting w maju 2031 r. wynosi 640 USD netto' },
          { page: 2, quote: 'Hosting w maju 2031 r.: 640 USD netto' },
        ],
        related: ['a1', 'a2'],
      },
    ]);
    expect(analysis.discrepancies).toEqual([]);
    expect(AnalysisSchema.safeParse(analysis).success).toBe(true);
  });

  it('sama zgodność kwot nie tworzy powiązania: bez pary od modelu nie ma nic', () => {
    // Hosting i wsparcie kosztują tyle samo, ale nikt nie stwierdził, że to ta sama sprawa.
    expect(withRelations([]).relations).toEqual([]);
    expect(withRelations(undefined).relations).toEqual([]);
  });

  it('odrzuca parę, której cytatu nie ma w dokumencie albo oba wskazują to samo miejsce', () => {
    const missing = {
      ...hosting,
      sources: [hosting.sources[0], { page: 2, quote: 'Hosting w maju 2031 r.: 999 USD netto' }],
    };
    const samePlace = { ...hosting, sources: [hosting.sources[0], hosting.sources[0]] };
    expect(withRelations([missing, samePlace]).relations).toEqual([]);
  });

  it('odrzuca parę bez wspólnej wartości, na innej podstawie albo z inną datą', () => {
    const otherValue = {
      subject: 'hosting',
      sources: [hosting.sources[0], { page: 2, quote: 'Hosting w czerwcu 2031 r.: 700 USD netto' }],
    };
    const netGross = {
      subject: 'kaucja',
      sources: [
        { page: 1, quote: 'Kaucja 2 000,00 zł netto' },
        { page: 2, quote: 'Kaucja 2 460,00 zł brutto' },
      ],
    };
    const otherDate = {
      subject: 'termin kaucji',
      sources: [
        { page: 1, quote: 'Kaucja 2 000,00 zł netto płatna do 10.05.2031' },
        { page: 2, quote: 'Kaucja 2 460,00 zł brutto płatna do 12.05.2031' },
      ],
    };
    expect(withRelations([otherValue, netGross, otherDate]).relations).toEqual([]);
  });

  it('wspólny rok to za mało, żeby uznać dwa zapisy za ten sam', () => {
    const onlyYear = {
      subject: 'hosting',
      sources: [
        { page: 1, quote: 'w maju 2031 r.' },
        { page: 2, quote: 'Hosting w czerwcu 2031 r.' },
      ],
    };
    expect(withRelations([onlyYear]).relations).toEqual([]);
  });

  it('nie powtarza tej samej pary i nie dubluje pary pokazanej już jako rozbieżność', () => {
    expect(withRelations([hosting, hosting]).relations).toHaveLength(1);
    const asConflict = {
      kind: 'amendment' as const,
      description: 'Załącznik powtarza opłatę.',
      sources: hosting.sources,
    };
    const analysis = withRelations([hosting], { discrepancies: [asConflict] });
    expect(analysis.discrepancies).toHaveLength(1);
    expect(analysis.relations).toEqual([]);
  });
});
