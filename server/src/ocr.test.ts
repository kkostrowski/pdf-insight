import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OcrBlock } from '../../shared/schema';
import { fakeJpeg } from './testJpeg';
import { ProviderError, type OcrPageOutcome } from './providers/types';

// Kolejka, paczki i ponowienia OCR sprawdzane na podstawionym dostawcy: żadne żądanie nie
// wychodzi do prawdziwej usługi. "answers" to kolejne odpowiedzi dostawcy na kolejne
// wywołania; "calls" zapisuje, ile stron dostało każde wywołanie.
let answers: Array<OcrPageOutcome[] | Error> = [];
let calls: number[] = [];
const recognize = vi.fn(async (jpegs: Uint8Array[]): Promise<OcrPageOutcome[]> => {
  calls.push(jpegs.length);
  const next = answers.shift() ?? jpegs.map((): OcrPageOutcome => ({ status: 'failed' }));
  if (next instanceof Error) throw next;
  return next;
});
vi.mock('./providers', () => ({
  ocrProvider: { name: 'test', ready: true, recognize: (jpegs: Uint8Array[]) => recognize(jpegs) },
}));

const { ocrPages } = await import('./ocr');

const blocks: OcrBlock[] = [{ type: 'text', box: [0, 0, 500, 100], text: 'Treść' }];
const read: OcrPageOutcome = { status: 'read', blocks };
const empty: OcrPageOutcome = { status: 'empty' };
const incomplete: OcrPageOutcome = { status: 'incomplete' };
const failed: OcrPageOutcome = { status: 'failed' };
const image = Buffer.from(fakeJpeg(100, 100)).toString('base64');

/** Uruchamia rozpoznanie "count" stron z podanymi odpowiedziami dostawcy. */
async function run(count: number, ...given: Array<OcrPageOutcome[] | Error>) {
  answers = given;
  calls = [];
  const pending = ocrPages(new Array<string>(count).fill(image), new AbortController().signal);
  await vi.runAllTimersAsync(); // przewija przerwy między próbami
  return (await pending).pages;
}

beforeEach(() => {
  vi.useFakeTimers();
  recognize.mockClear();
});
afterEach(() => vi.useRealTimers());

describe('ocrPages: jedna strona po wszystkich próbach', () => {
  it('odczyt za pierwszym razem kończy pracę', async () => {
    expect(await run(1, [read])).toEqual([{ status: 'read', blocks, attempts: 1 }]);
  });

  it('po pustej albo błędnej odpowiedzi próbuje ponownie i oddaje treść', async () => {
    expect(await run(1, [empty], [read])).toMatchObject([{ status: 'read', attempts: 2 }]);
    expect(await run(1, new Error('sieć'), [failed], [read])).toMatchObject([
      { status: 'read', attempts: 3 },
    ]);
  });

  it('trzy poprawne puste odpowiedzi dają wynik "pusto", a nie awarię', async () => {
    expect(await run(1, [empty], [empty], [empty])).toEqual([
      { status: 'empty', blocks: [], attempts: 3 },
    ]);
  });

  it('błąd w odpowiedzi z kodem 200 to awaria, nie pusta strona', async () => {
    expect(await run(1, [failed], [failed], [failed])).toEqual([
      { status: 'failed', blocks: [], attempts: 3 },
    ]);
  });

  it('ucięta odpowiedź to wynik niepełny, także gdy inne próby były puste', async () => {
    expect(await run(1, [incomplete], [empty], [empty])).toMatchObject([{ status: 'incomplete' }]);
    expect(await run(1, [empty], [failed], [incomplete])).toMatchObject([{ status: 'incomplete' }]);
  });

  it('wyjątki połączenia przy każdej próbie to awaria', async () => {
    const down = () => new ProviderError('OCR HTTP 503', false);
    expect(await run(1, down(), down(), down())).toEqual([
      { status: 'failed', blocks: [], attempts: 3 },
    ]);
  });

  it('błędu trwałego (np. zły klucz) nie ponawia', async () => {
    expect(await run(1, new ProviderError('OCR HTTP 401', true), [read])).toEqual([
      { status: 'failed', blocks: [], attempts: 1 },
    ]);
    expect(recognize).toHaveBeenCalledTimes(1);
  });

  it('nie zaczyna pracy, gdy klient już zrezygnował', async () => {
    const gone = new AbortController();
    gone.abort();
    answers = [[read]];
    expect((await ocrPages([image, image], gone.signal)).pages).toEqual([
      { status: 'failed', blocks: [], attempts: 0 },
      { status: 'failed', blocks: [], attempts: 0 },
    ]);
    expect(recognize).not.toHaveBeenCalled();
  });

  it('obrazu, który nie jest JPEG-iem, nie wysyła do usługi', async () => {
    answers = [[read]];
    calls = [];
    const notJpeg = Buffer.from('to nie jest obraz').toString('base64');
    const { pages } = await ocrPages([notJpeg, image], new AbortController().signal);
    expect(pages).toEqual([
      { status: 'failed', blocks: [], attempts: 0 },
      { status: 'read', blocks, attempts: 1 },
    ]);
    // Do usługi poszedł tylko prawdziwy obraz, pojedynczo.
    expect(calls).toEqual([1]);
  });
});

describe('ocrPages: paczka stron i ponawianie braków', () => {
  it('kilka stron idzie jednym wywołaniem; komplet odpowiedzi kończy pracę', async () => {
    const pages = await run(3, [read, read, read]);
    expect(pages.map((page) => page.status)).toEqual(['read', 'read', 'read']);
    expect(calls).toEqual([3]);
  });

  it('ponawia pojedynczo tylko strony, których paczka nie oddała z treścią', async () => {
    const other: OcrBlock[] = [{ type: 'text', box: [0, 0, 10, 10], text: 'Druga' }];
    const pages = await run(4, [read, empty, read, failed], [{ status: 'read', blocks: other }]);
    // Strona 2 dostała treść z ponowienia, strona 4 nie doczekała się treści w żadnej próbie.
    expect(pages.map((page) => page.status)).toEqual(['read', 'read', 'read', 'failed']);
    expect(pages[1]).toEqual({ status: 'read', blocks: other, attempts: 2 });
    expect(pages[0].blocks).toBe(blocks);
    // Jedno wywołanie z paczką, potem same pojedyncze strony.
    expect(calls[0]).toBe(4);
    expect(calls.slice(1).every((size) => size === 1)).toBe(true);
    expect(pages[3].attempts).toBe(3);
  });

  it('strona pusta w paczce i pusta przy ponowieniach zostaje "pusta", ucięta "niepełna"', async () => {
    const pages = await run(2, [empty, incomplete], [empty], [empty], [empty], [empty]);
    expect(pages.map((page) => page.status)).toEqual(['empty', 'incomplete']);
  });

  it('gdy paczka zawiedzie w całości, każda strona idzie pojedynczo', async () => {
    const pages = await run(2, new ProviderError('OCR HTTP 503', false), [read], [read]);
    expect(pages.map((page) => page.status)).toEqual(['read', 'read']);
    expect(calls).toEqual([2, 1, 1]);
  });

  it('nie ufa paczce, gdy adapter odda inną liczbę wyników niż stron', async () => {
    const pages = await run(3, [read, read], [read], [read], [read]);
    expect(calls).toEqual([3, 1, 1, 1]);
    expect(pages.map((page) => page.attempts)).toEqual([2, 2, 2]);
  });

  it('podaje pomiar: ile stron czytano ponownie', async () => {
    answers = [[read, empty, read], [read]];
    const pending = ocrPages([image, image, image], new AbortController().signal);
    await vi.runAllTimersAsync();
    expect((await pending).timing).toMatchObject({ retried: 1, queueMs: 0 });
  });
});
