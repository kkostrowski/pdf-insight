import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OcrBlock } from '../../shared/schema';
import { ProviderError, type OcrPageOutcome } from './providers/types';

// Kolejka i ponowienia OCR sprawdzane na podstawionym dostawcy: żadne żądanie nie wychodzi
// do prawdziwej usługi. "answers" to kolejne odpowiedzi dostawcy na kolejne próby.
let answers: Array<OcrPageOutcome | Error> = [];
const recognize = vi.fn(async (): Promise<OcrPageOutcome> => {
  const next = answers.shift() ?? { status: 'failed' };
  if (next instanceof Error) throw next;
  return next;
});
vi.mock('./providers', () => ({
  ocrProvider: { name: 'test', ready: true, recognize: () => recognize() },
}));

const { ocrPage } = await import('./ocr');

const blocks: OcrBlock[] = [{ type: 'text', box: [0, 0, 500, 100], text: 'Treść' }];
const read: OcrPageOutcome = { status: 'read', blocks };
const empty: OcrPageOutcome = { status: 'empty' };
const incomplete: OcrPageOutcome = { status: 'incomplete' };
const failed: OcrPageOutcome = { status: 'failed' };

/** Uruchamia rozpoznanie jednej strony z podanymi odpowiedziami dostawcy. */
async function run(...given: Array<OcrPageOutcome | Error>) {
  answers = given;
  const pending = ocrPage('AA==', new AbortController().signal);
  await vi.runAllTimersAsync(); // przewija przerwy między próbami
  return pending;
}

describe('ocrPage: wynik strony po wszystkich próbach', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    recognize.mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it('odczyt za pierwszym razem kończy pracę', async () => {
    expect(await run(read)).toEqual({ status: 'read', blocks, attempts: 1 });
  });

  it('po pustej albo błędnej odpowiedzi próbuje ponownie i oddaje treść', async () => {
    expect(await run(empty, read)).toMatchObject({ status: 'read', attempts: 2 });
    expect(await run(new Error('sieć'), failed, read)).toMatchObject({
      status: 'read',
      attempts: 3,
    });
  });

  it('trzy poprawne puste odpowiedzi dają wynik "pusto", a nie awarię', async () => {
    expect(await run(empty, empty, empty)).toEqual({ status: 'empty', blocks: [], attempts: 3 });
  });

  it('błąd w odpowiedzi z kodem 200 to awaria, nie pusta strona', async () => {
    expect(await run(failed, failed, failed)).toEqual({
      status: 'failed',
      blocks: [],
      attempts: 3,
    });
  });

  it('ucięta odpowiedź to wynik niepełny, także gdy inne próby były puste', async () => {
    expect(await run(incomplete, incomplete, incomplete)).toMatchObject({ status: 'incomplete' });
    expect(await run(incomplete, empty, empty)).toMatchObject({ status: 'incomplete' });
    expect(await run(empty, failed, incomplete)).toMatchObject({ status: 'incomplete' });
  });

  it('wyjątki połączenia przy każdej próbie to awaria', async () => {
    const down = () => new ProviderError('OCR HTTP 503', false);
    expect(await run(down(), down(), down())).toEqual({
      status: 'failed',
      blocks: [],
      attempts: 3,
    });
  });

  it('błędu trwałego (np. zły klucz) nie ponawia', async () => {
    expect(await run(new ProviderError('OCR HTTP 401', true), read)).toEqual({
      status: 'failed',
      blocks: [],
      attempts: 1,
    });
    expect(recognize).toHaveBeenCalledTimes(1);
  });

  it('nie zaczyna pracy, gdy klient już zrezygnował', async () => {
    const gone = new AbortController();
    gone.abort();
    answers = [read];
    expect(await ocrPage('AA==', gone.signal)).toEqual({
      status: 'failed',
      blocks: [],
      attempts: 0,
    });
  });
});
