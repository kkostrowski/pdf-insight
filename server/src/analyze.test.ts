import { describe, expect, it } from 'vitest';
import type { ChunkResponse, PageText } from '../../shared/schema';
import { ModelResponseSchema } from '../../shared/schema';
import { analyzePages, askForJson, mergeChunks, parseJsonObject, splitIntoChunks } from './analyze';
import { HttpError } from './http';

const good = {
  language: 'pl',
  type: 'umowa',
  title: 'Umowa',
  date: null,
  summarySentences: ['Jeden.', 'Dwa.', 'Trzy.'],
  keyPoints: ['a', 'b', 'c'],
  entities: { organizations: ['Firma A'], people: ['Jan Kowalski'] },
  amounts: [{ quote: 'cytat', value: 100, currency: 'PLN', context: 'cena', sourcePage: 1 }],
  dates: [{ quote: 'cytat', date: '2025-05-15', context: 'zawarcie', sourcePage: 1 }],
  keywords: ['umowa'],
};
const bad = { ...good, summarySentences: ['Za krótko.'] };

/**
 * Udawany model: zwraca kolejne przygotowane odpowiedzi i zapisuje wywołania
 * (liczbę wiadomości oraz to, czy proszono o namysł).
 */
function fakeModel(answers: string[]) {
  const calls: number[] = [];
  const reasoning: boolean[] = [];
  const ask = async (messages: Array<{ content: string }>, withReasoning: boolean) => {
    calls.push(messages.length);
    reasoning.push(withReasoning);
    return answers[calls.length - 1] ?? '';
  };
  return { ask, calls, reasoning };
}

describe('parseJsonObject', () => {
  it('czyta JSON otoczony blokiem kodu', () => {
    expect(parseJsonObject('```json\n{"a": 1}\n```')).toEqual({ a: 1 });
  });

  it('zgłasza brak obiektu', () => {
    expect(() => parseJsonObject('brak danych')).toThrow();
  });
});

describe('askForJson: jedna ponowna próba (reguła z briefu)', () => {
  it('dobra odpowiedź za pierwszym razem: jedno wywołanie', async () => {
    const model = fakeModel([JSON.stringify(good)]);
    await expect(askForJson(ModelResponseSchema, [], model.ask)).resolves.toMatchObject({
      type: 'umowa',
    });
    expect(model.calls).toHaveLength(1);
  });

  it('zła, potem dobra: wynik po dwóch wywołaniach, a model dostaje opis błędu', async () => {
    const model = fakeModel([JSON.stringify(bad), JSON.stringify(good)]);
    await expect(askForJson(ModelResponseSchema, [], model.ask)).resolves.toMatchObject({
      type: 'umowa',
    });
    // drugie wywołanie niesie dwie dodatkowe wiadomości: poprzednią odpowiedź i opis błędu
    expect(model.calls).toEqual([0, 2]);
  });

  it('zła i zła: błąd po dokładnie dwóch wywołaniach, bez trzeciej próby', async () => {
    const model = fakeModel([JSON.stringify(bad), 'to nie jest json', JSON.stringify(good)]);
    await expect(askForJson(ModelResponseSchema, [], model.ask)).rejects.toBeInstanceOf(HttpError);
    expect(model.calls).toHaveLength(2);
  });
});

const pageOf = (page: number, length: number): PageText => ({
  page,
  text: 'x'.repeat(length),
  source: 'text',
});

describe('splitIntoChunks', () => {
  it('dzieli na granicach stron i nie gubi żadnej strony', () => {
    const chunks = splitIntoChunks(
      [pageOf(1, 40), pageOf(2, 40), pageOf(3, 40), pageOf(4, 10)],
      100,
    );
    expect(chunks.map((chunk) => chunk.map((page) => page.page))).toEqual([
      [1, 2],
      [3, 4],
    ]);
  });

  it('strona dłuższa niż limit trafia do własnego fragmentu', () => {
    const chunks = splitIntoChunks([pageOf(1, 10), pageOf(2, 500), pageOf(3, 10)], 100);
    expect(chunks.map((chunk) => chunk.length)).toEqual([1, 1, 1]);
  });
});

describe('mergeChunks', () => {
  it('usuwa powtórzenia między fragmentami', () => {
    const first = { ...good } as ChunkResponse;
    const second = {
      ...good,
      entities: { organizations: ['FIRMA A', 'Firma B'], people: ['Jan Kowalski'] },
      amounts: [
        ...good.amounts,
        { quote: 'cytat', value: 200, currency: 'EUR', context: 'licencja', sourcePage: 7 },
      ],
      aiInstructionPages: [7],
    } as ChunkResponse;
    const merged = mergeChunks([first, second]);
    expect(merged.entities.organizations).toEqual(['Firma A', 'Firma B']);
    expect(merged.entities.people).toEqual(['Jan Kowalski']);
    expect(merged.amounts.map((amount) => amount.value)).toEqual([100, 200]);
    expect(merged.dates).toHaveLength(1);
    expect(merged.aiInstructionPages).toEqual([7]);
  });
});

describe('analyzePages', () => {
  it('krótki dokument: dwa równoległe pytania, opis z namysłem, liczby bez', async () => {
    const model = fakeModel([JSON.stringify(good), JSON.stringify(good)]);
    const { result, chunks } = await analyzePages([pageOf(1, 500)], model.ask);
    expect(chunks).toBe(1);
    expect(model.reasoning).toEqual([true, false]);
    expect(result.title).toBe('Umowa');
    expect(result.amounts).toHaveLength(1);
  });

  it('łączy strony z tekstem skierowanym do AI zgłoszone przez oba pytania', async () => {
    const model = fakeModel([
      JSON.stringify({ ...good, aiInstructionPages: [4] }),
      JSON.stringify({ ...good, aiInstructionPages: [4, 9] }),
    ]);
    const { result } = await analyzePages([pageOf(1, 500)], model.ask);
    expect(result.aiInstructionPages).toEqual([4, 9]);
  });

  it('gdy jedno z pytań dwa razy dostaje złą odpowiedź, całość kończy się błędem', async () => {
    const model = fakeModel([JSON.stringify(good), 'to nie json', 'nadal nie json']);
    await expect(analyzePages([pageOf(1, 500)], model.ask)).rejects.toBeInstanceOf(HttpError);
  });

  it('długi dokument: dwa pytania na fragment plus końcowe podsumowanie', async () => {
    const overview = JSON.stringify({
      ...good,
      summarySentences: ['Całość 1.', 'Całość 2.', 'Całość 3.'],
    });
    const model = fakeModel([...Array.from({ length: 6 }, () => JSON.stringify(good)), overview]);
    const pages = [pageOf(1, 50_000), pageOf(2, 50_000), pageOf(3, 50_000)];
    const { result, chunks } = await analyzePages(pages, model.ask);
    expect(chunks).toBe(3);
    expect(model.calls).toHaveLength(7);
    expect(result.summarySentences[0]).toBe('Całość 1.');
    expect(result.amounts).toHaveLength(1);
  });
});
