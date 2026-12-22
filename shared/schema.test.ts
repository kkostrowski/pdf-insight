import { describe, expect, it } from 'vitest';
import { hasEnoughContent, OCR_PAGES_PER_REQUEST } from './limits';
import {
  AnalysisSchema,
  CheckSchema,
  ChecksSchema,
  isRealDate,
  ModelResponseSchema,
  NumbersSchema,
  OcrRequestSchema,
  OcrResponseSchema,
  type ModelResponse,
} from './schema';

/** Poprawna odpowiedź modelu, od której zaczyna każdy test (potem psujemy jedno pole). */
function validResponse(): ModelResponse {
  return {
    language: 'pl',
    type: 'umowa',
    title: 'Umowa serwisowa',
    date: '2026-09-01',
    summarySentences: ['Pierwsze zdanie.', 'Drugie zdanie.', 'Trzecie zdanie.'],
    keyPoints: ['Okres umowy 12 mies.', 'Płatność w 14 dni', 'SLA 99,5%'],
    entities: { organizations: ['Przykład sp. z o.o.'], people: [] },
    amounts: [
      { quote: 'cytat', value: 12500, currency: 'PLN', context: 'wynagrodzenie', sourcePage: 1 },
    ],
    dates: [{ quote: 'cytat', date: '2026-10-01', context: 'termin płatności', sourcePage: 2 }],
    keywords: ['serwis', 'SLA'],
  };
}

const sentences = (count: number) => Array.from({ length: count }, (_, i) => `Zdanie ${i + 1}.`);

describe('ModelResponseSchema', () => {
  it('przyjmuje poprawną odpowiedź', () => {
    expect(ModelResponseSchema.safeParse(validResponse()).success).toBe(true);
  });

  it('pilnuje 3–5 zdań podsumowania', () => {
    for (const [count, ok] of [
      [2, false],
      [3, true],
      [5, true],
      [6, false],
    ] as const) {
      const result = ModelResponseSchema.safeParse({
        ...validResponse(),
        summarySentences: sentences(count),
      });
      expect(result.success, `${count} zdań`).toBe(ok);
    }
  });

  it('pilnuje 3–7 kluczowych punktów', () => {
    for (const [count, ok] of [
      [2, false],
      [3, true],
      [7, true],
      [8, false],
    ] as const) {
      const result = ModelResponseSchema.safeParse({
        ...validResponse(),
        keyPoints: sentences(count),
      });
      expect(result.success, `${count} punktów`).toBe(ok);
    }
  });

  it('nie liczy zdań po kropkach: skróty nie psują walidacji', () => {
    const result = ModelResponseSchema.safeParse({
      ...validResponse(),
      summarySentences: [
        'Umowę zawarła Alfa Transport sp. z o.o. w dniu 15.05.2025 r.',
        'Kwota to 1,5 mln zł.',
        'Obowiązuje do 2027 r.',
      ],
    });
    expect(result.success).toBe(true);
  });

  it('odrzuca puste zdanie w podsumowaniu', () => {
    const result = ModelResponseSchema.safeParse({
      ...validResponse(),
      summarySentences: ['Pierwsze.', '   ', 'Trzecie.'],
    });
    expect(result.success).toBe(false);
  });

  it('odrzuca brak wymaganego pola', () => {
    const withoutKeywords: Record<string, unknown> = validResponse();
    delete withoutKeywords.keywords;
    expect(ModelResponseSchema.safeParse(withoutKeywords).success).toBe(false);
  });

  it('odrzuca zły typ wartości', () => {
    const broken = {
      ...validResponse(),
      amounts: [{ quote: 'cytat', value: '12 500', currency: 'PLN', context: 'x', sourcePage: 1 }],
    };
    expect(ModelResponseSchema.safeParse(broken).success).toBe(false);
  });

  it('odrzuca typ dokumentu spoza listy z briefu', () => {
    expect(ModelResponseSchema.safeParse({ ...validResponse(), type: 'contract' }).success).toBe(
      false,
    );
  });

  it('odrzuca nieistniejącą datę i przyjmuje dzień przestępny', () => {
    const withDate = (date: string) => ({
      ...validResponse(),
      dates: [{ quote: 'cytat', date, context: 'x', sourcePage: 1 }],
    });
    expect(ModelResponseSchema.safeParse(withDate('2026-02-31')).success).toBe(false);
    expect(ModelResponseSchema.safeParse(withDate('15.05.2025')).success).toBe(false);
    expect(ModelResponseSchema.safeParse(withDate('2028-02-29')).success).toBe(true);
    expect(ModelResponseSchema.safeParse(withDate('2026-02-29')).success).toBe(false);
  });

  it('sprawdza prawdziwe kody ISO, a nie tylko liczbę liter', () => {
    const withCurrency = (currency: string) => ({
      ...validResponse(),
      amounts: [{ quote: 'cytat', value: 1, currency, context: 'x', sourcePage: 1 }],
    });
    expect(ModelResponseSchema.safeParse(withCurrency('ZŁ')).success).toBe(false);
    expect(ModelResponseSchema.safeParse(withCurrency('ABC')).success).toBe(false);
    expect(ModelResponseSchema.safeParse(withCurrency('EUR')).success).toBe(true);
    expect(ModelResponseSchema.safeParse({ ...validResponse(), language: 'xx' }).success).toBe(
      false,
    );
  });

  it('pozwala na brak informacji: null i puste listy', () => {
    const result = ModelResponseSchema.safeParse({
      ...validResponse(),
      title: null,
      date: null,
      amounts: [],
      dates: [],
      keywords: [],
      entities: { organizations: [], people: [] },
    });
    expect(result.success).toBe(true);
  });

  it('nie wywraca się na dodatkowym polu od modelu', () => {
    expect(ModelResponseSchema.safeParse({ ...validResponse(), confidence: 0.9 }).success).toBe(
      true,
    );
  });
});

describe('pozycje z pustym polem w odpowiedzi modelu', () => {
  it('pomija kwotę i datę z wartością null zamiast odrzucać całą odpowiedź', () => {
    const answer = validResponse();
    const parsed = NumbersSchema.safeParse({
      amounts: [
        ...answer.amounts,
        {
          quote: '30% wynagrodzenia',
          value: null,
          currency: 'PLN',
          context: 'zaliczka',
          sourcePage: 1,
        },
      ],
      dates: [
        ...answer.dates,
        { quote: 'po odbiorze', date: null, context: 'termin', sourcePage: 1 },
      ],
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.amounts).toHaveLength(1);
    expect(parsed.data?.dates).toHaveLength(1);
  });

  it('nadal odrzuca pozycję z błędną, ale niepustą wartością', () => {
    const answer = validResponse();
    const broken = { ...answer.amounts[0], currency: 'złotych' };
    expect(NumbersSchema.safeParse({ amounts: [broken], dates: [] }).success).toBe(false);
  });
});

describe('rozbieżności w odpowiedzi modelu', () => {
  const item = {
    kind: 'conflict',
    description: 'Dwa różne terminy.',
    sources: [
      { page: 1, quote: 'termin 14 dni' },
      { page: 3, quote: 'termin 30 dni' },
    ],
  };

  it('przyjmuje porównaną parę, także bez pól pomocniczych', () => {
    const pair = {
      firstPage: 1,
      firstQuote: 'termin 14 dni',
      secondPage: 3,
      secondQuote: 'termin 30 dni',
      relation: 'conflict',
    };
    const full = { ...pair, subject: 'termin', check: '14 to nie 30', description: 'Różne.' };
    expect(CheckSchema.safeParse(full).success).toBe(true);
    expect(CheckSchema.safeParse({ ...pair, description: null }).success).toBe(true);
  });

  it('odrzuca parę bez numeru strony, bez cytatu albo bez oceny', () => {
    const pair = { firstPage: 1, firstQuote: 'a', secondPage: 2, secondQuote: 'b', relation: 'x' };
    for (const broken of [
      { ...pair, secondPage: undefined },
      { ...pair, secondPage: 0 },
      { ...pair, secondQuote: undefined },
      { ...pair, relation: undefined },
    ]) {
      expect(CheckSchema.safeParse(broken).success).toBe(false);
    }
  });

  it('odpowiedź z niepełną parą nadal jest listą: niepełne pary odsiewa kod', () => {
    expect(ChecksSchema.safeParse({ checks: [{ firstPage: 1 }, 'tekst'] }).success).toBe(true);
    expect(ChecksSchema.safeParse({ checks: [] }).success).toBe(true);
    expect(ChecksSchema.safeParse({ checks: 'źle' }).success).toBe(false);
  });

  it('w pełnym wyniku modelu odrzuca nieznany rodzaj rozbieżności i pusty opis', () => {
    for (const broken of [
      { ...item, kind: 'wymyślony rodzaj' },
      { ...item, description: ' ' },
    ]) {
      expect(
        ModelResponseSchema.safeParse({ ...validResponse(), discrepancies: [broken] }).success,
      ).toBe(false);
    }
  });

  it('w pełnym wyniku modelu lista może być pusta albo oznaczona jako niesprawdzona', () => {
    for (const discrepancies of [[item], [], null, undefined]) {
      expect(ModelResponseSchema.safeParse({ ...validResponse(), discrepancies }).success).toBe(
        true,
      );
    }
  });
});

describe('hasEnoughContent', () => {
  it('przyjmuje krótki, ale treściwy dokument i odrzuca strzęp tekstu', () => {
    expect(
      hasEnoughContent(
        'Faktura 7. Wystawiona 3 maja 2025 przez Studio Dąb. Do zapłaty 120 PLN do 17 maja 2025.',
      ),
    ).toBe(true);
    expect(hasEnoughContent('Notatka.')).toBe(false);
    expect(hasEnoughContent('— — — . . . 1 2 3 a b c')).toBe(false);
    expect(hasEnoughContent('')).toBe(false);
  });
});

describe('AnalysisSchema (końcowy eksport)', () => {
  /** Przykład z briefu jako poprawny JSON (bez komentarzy), z dodanymi polami aplikacji. */
  const example = {
    document: {
      fileName: 'umowa.pdf',
      pages: 4,
      language: 'pl',
      type: 'umowa',
      title: 'Umowa serwisowa',
      date: '2026-09-01',
    },
    summary: 'Umowa określa zasady świadczenia usług. Trwa 12 miesięcy. Płatność w 14 dni.',
    keyPoints: ['Okres umowy 12 mies.', 'Płatność w 14 dni', 'SLA 99,5%'],
    entities: { organizations: ['Przykład sp. z o.o.'], people: [] },
    amounts: [
      {
        quote: 'cytat',
        value: 12500.0,
        currency: 'PLN',
        context: 'wynagrodzenie',
        sourcePage: 1,
        sourceType: 'text',
        verified: true,
      },
    ],
    dates: [
      {
        quote: 'cytat',
        date: '2026-10-01',
        context: 'termin płatności',
        sourcePage: 2,
        sourceType: 'image',
        verified: false,
      },
    ],
    keywords: ['serwis', 'SLA'],
    meta: {
      schemaVersion: '1.0',
      analyzedAt: '2026-12-21T18:00:00.000Z',
      model: 'test',
      durationMs: 1200,
      mode: 'full',
      pagesFromImage: [2],
      pagesCompared: [1, 2, 3, 4],
      pagesNotCompared: [],
      pagesUnreadable: [],
    },
    findings: [],
  };

  it('przyjmuje pełny wynik', () => {
    expect(AnalysisSchema.safeParse(example).success).toBe(true);
  });

  it('otwiera wynik zapisany przed dodaniem rozbieżności (historia starszej wersji)', () => {
    const parsed = AnalysisSchema.parse(example);
    expect(parsed.discrepancies).toEqual([]);
    expect(parsed.meta.pagesOcrFailed).toEqual([]);
    expect(parsed.meta.pageChecks).toEqual([]);
  });

  it('przyjmuje stan każdej strony i odrzuca nieznany status', () => {
    const withChecks = (check: string) => ({
      ...example,
      meta: { ...example.meta, pageChecks: [{ page: 1, source: 'none', check }] },
    });
    for (const check of ['compared', 'empty', 'unconfirmed', 'incomplete', 'failed', 'skipped']) {
      expect(AnalysisSchema.safeParse(withChecks(check)).success, check).toBe(true);
    }
    expect(AnalysisSchema.safeParse(withChecks('ok')).success).toBe(false);
  });

  it('wymaga co najmniej dwóch źródeł każdej rozbieżności', () => {
    const one = { kind: 'conflict', description: 'Opis.', sources: [{ page: 1, quote: 'a' }] };
    const two = { ...one, sources: [...one.sources, { page: 2, quote: 'b' }] };
    expect(AnalysisSchema.safeParse({ ...example, discrepancies: [one] }).success).toBe(false);
    expect(AnalysisSchema.safeParse({ ...example, discrepancies: [two] }).success).toBe(true);
  });

  it('wymaga wszystkich pól z briefu', () => {
    for (const key of [
      'document',
      'summary',
      'keyPoints',
      'entities',
      'amounts',
      'dates',
      'keywords',
    ]) {
      const broken: Record<string, unknown> = { ...example };
      delete broken[key];
      expect(AnalysisSchema.safeParse(broken).success, `bez pola ${key}`).toBe(false);
    }
  });

  it('odrzuca stronę numer 0 i pusty tytuł', () => {
    expect(
      AnalysisSchema.safeParse({ ...example, document: { ...example.document, pages: 0 } }).success,
    ).toBe(false);
    expect(
      AnalysisSchema.safeParse({ ...example, document: { ...example.document, title: '' } })
        .success,
    ).toBe(false);
  });
});

describe('isRealDate', () => {
  it('rozpoznaje prawdziwe i fałszywe daty', () => {
    expect(isRealDate('2025-05-15')).toBe(true);
    expect(isRealDate('2026-13-01')).toBe(false);
    expect(isRealDate('2026-04-31')).toBe(false);
    expect(isRealDate('2025-5-15')).toBe(false);
  });
});

describe('rozmowa z serwerem o odczycie obrazu stron', () => {
  const block = { type: 'text', box: [0, 0, 10, 10], text: 'x' };

  it('przyjmuje odpowiedź z dokładnym statusem strony i odrzuca nieznany status', () => {
    const page = (status: string) => ({ pages: [{ page: 1, ok: false, status, blocks: [] }] });
    for (const status of ['read', 'empty', 'incomplete', 'failed']) {
      expect(OcrResponseSchema.safeParse(page(status)).success, status).toBe(true);
    }
    expect(OcrResponseSchema.safeParse(page('maybe')).success).toBe(false);
  });

  it('przyjmuje odpowiedź starszego serwera, bez pola "status"', () => {
    const old = { pages: [{ page: 1, ok: true, blocks: [block] }] };
    expect(OcrResponseSchema.parse(old).pages[0].status).toBeUndefined();
  });

  it('serwer sam pilnuje liczby stron w jednym żądaniu', () => {
    const pages = (count: number) => ({
      pages: Array.from({ length: count }, (_, at) => ({ page: at + 1, image: 'A'.repeat(100) })),
    });
    expect(OcrRequestSchema.safeParse(pages(OCR_PAGES_PER_REQUEST)).success).toBe(true);
    expect(OcrRequestSchema.safeParse(pages(OCR_PAGES_PER_REQUEST + 1)).success).toBe(false);
    expect(OcrRequestSchema.safeParse(pages(0)).success).toBe(false);
  });
});
