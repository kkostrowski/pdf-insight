import { describe, expect, it } from 'vitest';
import { AnalysisSchema, type ModelResponse } from '../../shared/schema';
import { buildAnalysis } from './analysis';
import type { MergedPage } from './types';

const pages: MergedPage[] = [
  {
    page: 1,
    text: 'Umowa zawarta 15.05.2025 r. Wynagrodzenie 148 200,00 zł netto.',
    source: 'text',
    compared: true,
    hiddenLines: 2,
    numberDiff: null,
  },
  {
    page: 2,
    text: '## ANEKS\nAbonament 9 400,00 PLN netto od dnia 1 stycznia 2026 r.',
    source: 'image',
    compared: true,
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
    { quote: 'cytat', value: 148200, currency: 'PLN', context: 'wdrożenie netto', sourcePage: 1 },
    {
      quote: 'cytat',
      value: 9400,
      currency: 'PLN',
      context: 'abonament po aneksie',
      sourcePage: 2,
    },
    { quote: 'cytat', value: 1, currency: 'PLN', context: 'wartość umowy', sourcePage: 1 },
  ],
  dates: [
    { quote: 'cytat', date: '2025-05-15', context: 'zawarcie', sourcePage: 1 },
    { quote: 'cytat', date: '2026-01-01', context: 'nowy abonament', sourcePage: 2 },
    { quote: 'cytat', date: '2025-05-29', context: 'data wyliczona', sourcePage: 1 },
  ],
  keywords: ['serwis'],
};

const build = (override: Partial<ModelResponse> = {}) =>
  buildAnalysis({
    fileName: 'umowa.pdf',
    totalPages: 2,
    pages,
    model: 'test-model',
    response: { ...response, ...override },
    durationMs: 1234.6,
  });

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
      pagesFromImage: [2],
    });
  });

  it('potwierdza wartości ze wskazanej strony, oznacza wątpliwe i pomija te spoza dokumentu', () => {
    const analysis = build();
    // Kwoty 1 PLN nie ma na wskazanej stronie 1 (cyfra 1 pada tylko na stronie 2): niepotwierdzona.
    expect(analysis.amounts.map((amount) => amount.verified)).toEqual([true, true, false]);
    expect(analysis.amounts[1].sourceType).toBe('image');
    // Daty 2025-05-29 nie ma nigdzie w treści stron (model ją wyliczył): znika z wyniku.
    expect(analysis.dates.map((date) => date.date)).toEqual(['2025-05-15', '2026-01-01']);
    expect(
      analysis.findings.find((finding) => finding.type === 'omitted_values')?.description,
    ).toContain(': 1.');
    expect(analysis.findings.some((finding) => finding.type === 'unverified_values')).toBe(true);
  });

  it('prawdziwą liczbę wskazaną na złej stronie zostawia, ale oznacza jako niepotwierdzoną', () => {
    const analysis = build({
      amounts: [
        { quote: 'cytat', value: 9400, currency: 'PLN', context: 'abonament', sourcePage: 1 },
      ],
    });
    expect(analysis.amounts).toHaveLength(1);
    expect(analysis.amounts[0].verified).toBe(false);
    expect(analysis.findings.some((finding) => finding.type === 'unverified_values')).toBe(true);
  });

  it('zgłasza ukryty tekst bez cytowania jego treści', () => {
    const finding = build().findings.find((item) => item.type === 'hidden_text');
    expect(finding?.pages).toEqual([1]);
    expect(finding?.description).not.toContain('184');
  });

  it('zgłasza liczbę w podsumowaniu, której nie ma w dokumencie', () => {
    const analysis = build({
      summarySentences: [
        'Umowa dotyczy wdrożenia.',
        'Łączna wartość to 999 999 zł.',
        'Aneks podnosi abonament.',
      ],
    });
    expect(analysis.findings.some((finding) => finding.type === 'unsupported_numbers')).toBe(true);
    expect(build().findings.some((finding) => finding.type === 'unsupported_numbers')).toBe(false);
  });

  it('informuje o stronach odczytanych z obrazu i o tekście skierowanym do AI', () => {
    const analysis = build({ aiInstructionPages: [1] });
    expect(analysis.findings.find((finding) => finding.type === 'image_pages')?.pages).toEqual([2]);
    expect(analysis.findings.find((finding) => finding.type === 'ai_instruction')?.pages).toEqual([
      1,
    ]);
  });
});
