import { describe, expect, it, vi } from 'vitest';
import { GLOBAL_CONTEXT_CHARS } from '../../shared/limits';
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
const noDeadlines = JSON.stringify({ deadlines: [] });

type Question = 'description' | 'numbers' | 'discrepancies' | 'deadlines' | 'overview';

/** Rozpoznaje po instrukcji, o co model jest pytany. */
function questionOf(messages: Array<{ role: string; content: string }>): Question {
  const system = messages[0]?.role === 'system' ? messages[0].content : '';
  if (system.includes('"checks"')) return 'discrepancies';
  if (system.includes('"deadlines"')) return 'deadlines';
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
    const empty = { discrepancies: [noDiscrepancies], deadlines: [noDeadlines] };
    const queue =
      answers[question] ??
      (question === 'discrepancies' || question === 'deadlines' ? empty[question] : []);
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
        subject: 'liczba osób',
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

  it('krótki dokument: cztery równoległe pytania, liczby bez namysłu', async () => {
    const model = fakeModel({ description: [text], numbers: [text] });
    const { result, chunks } = await analyzePages([pageOf(1, 500)], model.ask);
    expect(chunks).toBe(1);
    expect([...model.asked].sort()).toEqual([
      'deadlines',
      'description',
      'discrepancies',
      'numbers',
    ]);
    expect(model.reasoning[model.asked.indexOf('numbers')]).toBe(false);
    expect(model.reasoning[model.asked.indexOf('description')]).toBe(true);
    expect(result.title).toBe('Umowa');
    expect(result.amounts).toHaveLength(1);
    expect(result.discrepancies).toEqual([]);
    expect(result.deadlines).toEqual([]);
    expect(result.consistency).toEqual({
      parts: 1,
      pairsAnswered: 1,
      deadlinesAnswered: 1,
      timedOut: false,
      pairs: 0,
      incompletePairs: 0,
    });
  });

  it('liczy pozycje z pustym polem, zanim je odsieje', async () => {
    const numbers = JSON.stringify({
      ...good,
      amounts: [...good.amounts, { ...good.amounts[0], value: null }],
      dates: [{ ...good.dates[0], date: null }],
    });
    const model = fakeModel({ description: [text], numbers: [numbers] });
    const { result } = await analyzePages([pageOf(1, 500)], model.ask);
    expect(result.amounts).toHaveLength(1);
    expect(result.dates).toHaveLength(0);
    expect(result.incompleteItems).toBe(2);
    expect(model.callsOf('numbers')).toEqual([2]); // bez ponownego pytania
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
    // Drugie dodatkowe pytanie odpowiedziało, więc kontrola jest częściowa, a nie pominięta.
    expect(result.consistency).toMatchObject({ pairsAnswered: 0, deadlinesAnswered: 1 });
  });

  const deadline = {
    ruleQuote: 'płatne w ciągu 10 dni od podpisania',
    rulePage: 1,
    amount: 10,
    unit: 'day',
    startEvent: 'podpisanie',
    startDate: '2025-05-15',
    startQuote: 'podpisano 15.05.2025',
    startPage: 1,
    statedDate: '2025-05-30',
    statedQuote: 'Termin: 30.05.2025',
    statedPage: 2,
  };

  it('przekazuje kompletne terminy i pomija niepełne, bez liczenia czegokolwiek', async () => {
    const model = fakeModel({
      description: [text],
      numbers: [text],
      deadlines: [
        JSON.stringify({
          deadlines: [deadline, { ...deadline, startDate: null }, { ...deadline, unit: 'chwila' }],
        }),
      ],
    });
    const { result } = await analyzePages([pageOf(1, 500)], model.ask);
    expect(result.deadlines).toEqual([deadline]);
  });

  it('błędna ocena pary ("same", "different_subject") nie gubi terminu: idzie osobnym pytaniem', async () => {
    const pair = {
      subject: 'termin płatności',
      firstPage: 1,
      firstQuote: deadline.ruleQuote,
      secondPage: 2,
      secondQuote: deadline.statedQuote,
      check: '15.05 + 10 dni to 25.05, a podano 30.05',
    };
    const model = fakeModel({
      description: [text],
      numbers: [text],
      discrepancies: [
        JSON.stringify({
          checks: [
            { ...pair, relation: 'same' },
            { ...pair, relation: 'different_subject' },
          ],
        }),
      ],
      deadlines: [JSON.stringify({ deadlines: [deadline] })],
    });
    const { result } = await analyzePages([pageOf(1, 500)], model.ask);
    expect(result.discrepancies).toEqual([]);
    expect(result.deadlines).toEqual([deadline]);
    expect(result.consistency?.pairs).toBe(2);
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
      // Para bez drugiego cytatu: model niczego tu nie porównał, więc nie liczymy jej.
      { subject: 'kara', firstPage: 1, firstQuote: 'kara 5%', secondPage: 2, relation: 'same' },
    ];
    const model = fakeModel({
      description: [text],
      numbers: [text],
      discrepancies: [JSON.stringify({ checks })],
    });
    const { result } = await analyzePages([pageOf(1, 500)], model.ask);
    expect(result.consistency).toMatchObject({ pairs: 3, incompletePairs: 1 });
    expect(result.discrepancies).toEqual([
      {
        kind: 'conflict',
        subject: 'termin',
        description: 'Różne terminy.',
        sources: [
          { page: 1, quote: 'termin 14 dni' },
          { page: 2, quote: 'termin 30 dni' },
        ],
      },
    ]);
  });

  it('dokument mieszczący się w jednym pytaniu: spójność na całym tekście, liczby w częściach', async () => {
    const model = fakeModel({ description: [text], numbers: [text] });
    const pages = [pageOf(1, 50_000), pageOf(2, 50_000), pageOf(3, 50_000)];
    const seen: Partial<Record<Question, number[]>> = {};
    const { result, chunks } = await analyzePages(pages, (messages, reasoning) => {
      // Zapisujemy, ile tekstu dostało każde pytanie: całość czy jedną część.
      const question = questionOf(messages);
      seen[question] = [...(seen[question] ?? []), messages[1].content.length];
      return model.ask(messages, reasoning);
    });
    expect(chunks).toBe(3);
    // Opis, rozbieżności i terminy raz, o całym tekście; liczby osobno dla każdej z 3 części.
    expect(model.callsOf('description')).toHaveLength(1);
    expect(model.callsOf('discrepancies')).toHaveLength(1);
    expect(model.callsOf('deadlines')).toHaveLength(1);
    expect(model.callsOf('numbers')).toHaveLength(3);
    expect(model.callsOf('overview')).toHaveLength(0);
    expect(seen.discrepancies?.[0]).toBeGreaterThan(150_000);
    expect(seen.deadlines?.[0]).toBeGreaterThan(150_000);
    expect(seen.description?.[0]).toBeGreaterThan(150_000);
    expect(Math.max(...(seen.numbers ?? []))).toBeLessThan(60_000);
    expect(result.amounts).toHaveLength(3);
    // Jedna kontrola całego dokumentu, a nie trzy kontrole fragmentów.
    expect(result.consistency).toMatchObject({ parts: 1, pairsAnswered: 1, deadlinesAnswered: 1 });
    // Długi tekst opisujemy bez namysłu: z namysłem to pytanie samo zabierało połowę limitu czasu.
    expect(model.reasoning.some(Boolean)).toBe(false);
  });

  it('każda część liczb z innym językiem niż opis dostaje własne dopytanie', async () => {
    const model = fakeModel({
      description: [JSON.stringify({ ...good, language: 'en' })],
      numbers: [
        JSON.stringify({ ...good, language: 'en' }),
        JSON.stringify({ ...good, language: 'pl' }),
        JSON.stringify({ ...good, language: 'en' }),
      ],
    });
    const pages = [pageOf(1, 50_000), pageOf(2, 50_000)];
    const { result } = await analyzePages(pages, model.ask);
    // Dwie części, z czego jedna odpowiedziała w innym języku: dwa pytania i jedno dopytanie.
    expect(model.callsOf('numbers').sort()).toEqual([2, 2, 4]);
    expect(result.language).toBe('en');
    expect(result.amounts).toHaveLength(2);
  });

  it('podaje rodzaj każdego pytania, żeby serwer mógł zmierzyć jego czas', async () => {
    const model = fakeModel({ description: [text], numbers: [text] });
    const kinds: string[] = [];
    await analyzePages([pageOf(1, 500)], (messages, reasoning, question) => {
      kinds.push(question);
      return model.ask(messages, reasoning);
    });
    expect(kinds.sort()).toEqual(['checks', 'deadlines', 'description', 'numbers']);
  });

  it('bardzo długi dokument: cztery pytania na fragment plus końcowe podsumowanie', async () => {
    const overview = JSON.stringify({
      ...good,
      summarySentences: ['Całość 1.', 'Całość 2.', 'Całość 3.'],
    });
    const model = fakeModel({ description: [text], numbers: [text], overview: [overview] });
    const pages = [1, 2, 3, 4, 5].map((page) => pageOf(page, 50_000));
    const { result, chunks } = await analyzePages(pages, model.ask);
    expect(chunks).toBe(5);
    expect(model.calls).toHaveLength(21);
    expect(model.callsOf('overview')).toHaveLength(1);
    expect(result.summarySentences[0]).toBe('Całość 1.');
    expect(result.amounts).toHaveLength(5);
    // Tekst nie mieści się w jednym pytaniu: każdy fragment był sprawdzany osobno, więc zakres
    // kontroli obejmuje pięć części i wynik nie może nazwać jej pełną.
    expect(result.consistency).toMatchObject({ parts: 5, pairsAnswered: 5, deadlinesAnswered: 5 });
    // Fragmenty opisujemy bez namysłu (liczy się czas), namysł dostaje tylko końcowe podsumowanie.
    const withReasoning = model.asked.filter((_, index) => model.reasoning[index]);
    expect(withReasoning).toEqual(['overview']);
  });

  it('granica kontroli całego tekstu: równo z progiem jeszcze całość, znak więcej już fragmenty', async () => {
    const quarter = GLOBAL_CONTEXT_CHARS / 4;
    const overview = JSON.stringify(good);
    const atLimit = fakeModel({ description: [text], numbers: [text] });
    const whole = await analyzePages(
      [1, 2, 3, 4].map((page) => pageOf(page, quarter)),
      atLimit.ask,
    );
    expect(whole.result.consistency).toMatchObject({ parts: 1 });
    expect(atLimit.callsOf('discrepancies')).toHaveLength(1);

    const overLimit = fakeModel({ description: [text], numbers: [text], overview: [overview] });
    const split = await analyzePages(
      [pageOf(1, quarter + 1), ...[2, 3, 4].map((page) => pageOf(page, quarter))],
      overLimit.ask,
    );
    expect(split.result.consistency?.parts).toBeGreaterThan(1);
    expect(overLimit.callsOf('overview')).toHaveLength(1);
  });

  it('pary ocenione jako zgodne oddaje jako zwykłe powiązania, poza rozbieżnościami', async () => {
    const checks = JSON.stringify({
      checks: [
        {
          subject: 'opłata za serwis w maju',
          firstPage: 1,
          firstQuote: 'opłata za serwis w maju to 400 zł',
          secondPage: 3,
          secondQuote: 'serwis w maju: 400 zł',
          check: 'oba zapisy podają 400 zł',
          relation: 'same',
          description: '',
        },
        {
          subject: '',
          firstPage: 1,
          firstQuote: 'cena 10 zł',
          secondPage: 2,
          secondQuote: 'cena 10 zł',
          relation: 'same',
        },
        {
          subject: 'dwie różne opłaty',
          firstPage: 1,
          firstQuote: 'opłata A 5 zł',
          secondPage: 2,
          secondQuote: 'opłata B 5 zł',
          relation: 'different_subject',
        },
      ],
    });
    const model = fakeModel({ description: [text], numbers: [text], discrepancies: [checks] });
    const { result } = await analyzePages([pageOf(1, 500)], model.ask);
    expect(result.discrepancies).toEqual([]);
    // Zostaje tylko para z nazwaną wspólną sprawą; "różne rzeczy" nie są powiązaniem.
    expect(result.relations).toEqual([
      {
        subject: 'opłata za serwis w maju',
        sources: [
          { page: 1, quote: 'opłata za serwis w maju to 400 zł' },
          { page: 3, quote: 'serwis w maju: 400 zł' },
        ],
      },
    ]);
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
    expect(model.calls).toHaveLength(4);
  });
});

describe('Rozdzielona ekstrakcja', () => {
  it('wysyła ten sam dokument, ponawia tylko uszkodzoną listę i zachowuje ostrzeżenia', async () => {
    vi.stubEnv('SPLIT_NUMBERS', '1');
    try {
      const calls: string[] = [];
      const { result } = await analyzePages(
        [
          { page: 1, text: 'Pierwszy tekst testowy', source: 'text' },
          { page: 2, text: 'Drugi tekst testowy', source: 'text' },
        ],
        async (messages, _, question) => {
          calls.push(question);
          if (question === 'amounts' || question === 'dates') {
            expect(messages[1].content).toContain('Pierwszy tekst');
            expect(messages[1].content).toContain('Drugi tekst');
          }
          if (question === 'amounts')
            return calls.filter((q) => q === 'amounts').length === 1
              ? '{}'
              : JSON.stringify({ language: 'pl', amounts: good.amounts, aiInstructionPages: [1] });
          if (question === 'dates')
            return JSON.stringify({ language: 'pl', dates: good.dates, aiInstructionPages: [2] });
          if (question === 'deadlines') return noDeadlines;
          if (question === 'checks') return noDiscrepancies;
          return JSON.stringify(good);
        },
      );
      expect(result.amounts).toEqual(good.amounts);
      expect(result.dates).toEqual(good.dates);
      expect(result.aiInstructionPages).toEqual([1, 2]);
      expect(calls.filter((q) => q === 'dates')).toHaveLength(1);
      expect(calls.filter((q) => q === 'amounts')).toHaveLength(2);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
