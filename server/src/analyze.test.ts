import { describe, expect, it } from 'vitest';
import type { ChunkResponse, PageText } from '../../shared/schema';
import { ModelResponseSchema } from '../../shared/schema';
import {
  analyzePages,
  askForJson,
  mapLimit,
  mergeChunks,
  parseJsonObject,
  splitIntoChunks,
  toDiscrepancies,
} from './analyze';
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

const noDiscrepancies = JSON.stringify({ checks: [] });

type Question = 'description' | 'numbers' | 'discrepancies' | 'overview';

/** Rozpoznaje po instrukcji, o co model jest pytany. */
function questionOf(messages: Array<{ role: string; content: string }>): Question {
  const system = messages[0]?.role === 'system' ? messages[0].content : '';
  if (system.includes('"checks"')) return 'discrepancies';
  if (system.includes('"amounts"')) return 'numbers';
  if (system.includes('final step')) return 'overview';
  return 'description';
}

/**
 * Udawany model. Dla każdego rodzaju pytania zwraca kolejne przygotowane odpowiedzi
 * (ostatnią powtarza) i zapisuje wywołania: rodzaj pytania, liczbę wiadomości, namysł.
 * Lista zamiast obiektu oznacza kolejne odpowiedzi na pytanie o opis.
 */
function fakeModel(prepared: string[] | Partial<Record<Question, string[]>>) {
  const answers: Partial<Record<Question, string[]>> = Array.isArray(prepared)
    ? { description: prepared }
    : prepared;
  const calls: number[] = [];
  const asked: Question[] = [];
  const reasoning: boolean[] = [];
  const ask = async (
    messages: Array<{ role: string; content: string }>,
    withReasoning: boolean,
  ) => {
    const question = questionOf(messages);
    const queue = answers[question] ?? (question === 'discrepancies' ? [noDiscrepancies] : []);
    const used = asked.filter((item) => item === question).length;
    calls.push(messages.length);
    asked.push(question);
    reasoning.push(withReasoning);
    return queue[Math.min(used, queue.length - 1)] ?? '';
  };
  /** Liczby wiadomości w wywołaniach jednego rodzaju pytania. */
  const callsOf = (question: Question) => calls.filter((_, index) => asked[index] === question);
  return { ask, calls, asked, reasoning, callsOf };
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

  it('stronę dłuższą niż limit tnie na części o tym samym numerze, bez gubienia tekstu', () => {
    const long: PageText = {
      page: 2,
      text: `${'a'.repeat(90)}\n${'b'.repeat(90)}`,
      source: 'text',
    };
    const chunks = splitIntoChunks([pageOf(1, 10), long, pageOf(3, 10)], 100);
    expect(
      chunks.every((chunk) => chunk.reduce((sum, page) => sum + page.text.length, 0) <= 100),
    ).toBe(true);
    const parts = chunks.flat().filter((page) => page.page === 2);
    expect(parts).toHaveLength(2);
    expect(parts.map((page) => page.text).join('')).toBe(long.text);
  });
});

describe('mapLimit', () => {
  it('zachowuje kolejność wyników i nie przekracza limitu zadań naraz', async () => {
    let running = 0;
    let most = 0;
    const results = await mapLimit([1, 2, 3, 4, 5, 6, 7], 3, async (item) => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      return item * 10;
    });
    expect(results).toEqual([10, 20, 30, 40, 50, 60, 70]);
    expect(most).toBe(3);
  });
});

describe('mergeChunks', () => {
  it('usuwa powtórzenia podmiotów, ale zostawia tę samą kwotę z różnych miejsc', () => {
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
    // Dwa etapy w tej samej cenie na tej samej stronie to dwa wpisy, a nie powtórzenie.
    expect(merged.amounts.map((amount) => amount.value)).toEqual([100, 100, 200]);
    expect(merged.dates).toHaveLength(2);
    expect(merged.aiInstructionPages).toEqual([7]);
  });
});

describe('toDiscrepancies', () => {
  const pair = { firstPage: 1, firstQuote: 'a', secondPage: 2, secondQuote: 'b' };

  it('pomija nieznaną ocenę i niepełną parę, a przy braku opisu używa nazwy porównywanej rzeczy', () => {
    expect(
      toDiscrepancies([
        { ...pair, relation: 'wymyślona ocena', description: 'coś' },
        { ...pair, subject: 'liczba osób', relation: 'amendment', description: ' ' },
        { ...pair, relation: 'conflict' },
        { ...pair, secondQuote: undefined, relation: 'conflict', description: 'bez cytatu' },
        { ...pair, firstPage: 0, relation: 'conflict', description: 'zła strona' },
        'to nie jest para',
      ]),
    ).toEqual([
      {
        kind: 'amendment',
        description: 'liczba osób',
        sources: [
          { page: 1, quote: 'a' },
          { page: 2, quote: 'b' },
        ],
      },
    ]);
  });
});

describe('analyzePages', () => {
  const text = JSON.stringify(good);

  it('krótki dokument: trzy równoległe pytania, liczby bez namysłu', async () => {
    const model = fakeModel({ description: [text], numbers: [text] });
    const { result, chunks } = await analyzePages([pageOf(1, 500)], model.ask);
    expect(chunks).toBe(1);
    expect([...model.asked].sort()).toEqual(['description', 'discrepancies', 'numbers']);
    expect(model.reasoning[model.asked.indexOf('numbers')]).toBe(false);
    expect(model.reasoning[model.asked.indexOf('description')]).toBe(true);
    expect(result.title).toBe('Umowa');
    expect(result.amounts).toHaveLength(1);
    expect(result.discrepancies).toEqual([]);
  });

  it('łączy strony z tekstem skierowanym do AI zgłoszone przez oba pytania', async () => {
    const model = fakeModel({
      description: [JSON.stringify({ ...good, aiInstructionPages: [4] })],
      numbers: [JSON.stringify({ ...good, aiInstructionPages: [4, 9] })],
    });
    const { result } = await analyzePages([pageOf(1, 500)], model.ask);
    expect(result.aiInstructionPages).toEqual([4, 9]);
  });

  it('gdy pytanie o liczby dwa razy dostaje złą odpowiedź, całość kończy się błędem', async () => {
    const model = fakeModel({ description: [text], numbers: ['to nie json', 'nadal nie json'] });
    await expect(analyzePages([pageOf(1, 500)], model.ask)).rejects.toBeInstanceOf(HttpError);
  });

  it('błąd pytania o rozbieżności nie psuje analizy: lista jest oznaczona jako niesprawdzona', async () => {
    const model = fakeModel({
      description: [text],
      numbers: [text],
      discrepancies: ['to nie json', '{"checks": "źle"}'],
    });
    const { result } = await analyzePages([pageOf(1, 500)], model.ask);
    expect(result.discrepancies).toBeNull();
    expect(result.amounts).toHaveLength(1);
  });

  it('z par porównanych przez model zostawia tylko rozbieżności', async () => {
    const pair = {
      firstPage: 1,
      firstQuote: 'termin 14 dni',
      secondPage: 2,
      secondQuote: 'termin 30 dni',
    };
    const checks = [
      {
        ...pair,
        subject: 'termin',
        check: '14 to nie 30',
        relation: 'conflict',
        description: 'Różne terminy.',
      },
      { ...pair, subject: 'cena', check: 'ta sama kwota', relation: 'same', description: '' },
      { ...pair, subject: 'dwie opłaty', relation: 'different_subject' },
    ];
    const model = fakeModel({
      description: [text],
      numbers: [text],
      discrepancies: [JSON.stringify({ checks })],
    });
    const { result } = await analyzePages([pageOf(1, 500)], model.ask);
    expect(result.discrepancies).toEqual([
      {
        kind: 'conflict',
        description: 'Różne terminy.',
        sources: [
          { page: 1, quote: 'termin 14 dni' },
          { page: 2, quote: 'termin 30 dni' },
        ],
      },
    ]);
  });

  it('długi dokument: trzy pytania na fragment plus końcowe podsumowanie', async () => {
    const overview = JSON.stringify({
      ...good,
      summarySentences: ['Całość 1.', 'Całość 2.', 'Całość 3.'],
    });
    const model = fakeModel({ description: [text], numbers: [text], overview: [overview] });
    const pages = [pageOf(1, 50_000), pageOf(2, 50_000), pageOf(3, 50_000)];
    const { result, chunks } = await analyzePages(pages, model.ask);
    expect(chunks).toBe(3);
    expect(model.calls).toHaveLength(10);
    expect(model.callsOf('overview')).toHaveLength(1);
    expect(result.summarySentences[0]).toBe('Całość 1.');
    expect(result.amounts).toHaveLength(3);
  });

  it('gdy pytanie o liczby przyjęło inny język niż opis, prosi raz o poprawienie opisów', async () => {
    const model = fakeModel({
      description: [JSON.stringify({ ...good, language: 'en' })],
      numbers: [
        JSON.stringify({ ...good, language: 'pl' }),
        JSON.stringify({
          ...good,
          language: 'en',
          amounts: [{ ...good.amounts[0], context: 'price' }],
        }),
      ],
    });
    const { result } = await analyzePages([pageOf(1, 500)], model.ask);
    // Drugie wywołanie niesie poprzednią odpowiedź i polecenie poprawy (2 + 2 wiadomości).
    expect(model.callsOf('numbers')).toEqual([2, 4]);
    expect(result.language).toBe('en');
    expect(result.amounts[0].context).toBe('price');
  });

  it('gdy języki obu odpowiedzi są zgodne, nie ma dodatkowego wywołania', async () => {
    const answer = JSON.stringify({ ...good, language: 'en' });
    const model = fakeModel({ description: [answer], numbers: [answer] });
    await analyzePages([pageOf(1, 500)], model.ask);
    expect(model.calls).toHaveLength(3);
  });
});
