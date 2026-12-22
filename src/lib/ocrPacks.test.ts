import { describe, expect, it } from 'vitest';
import type { OcrBlock, OcrResponse } from '../../shared/schema';
import { ApiError } from '../api/client';
import { createOcrPacks, type PageImage } from './ocrPacks';

const blocks: OcrBlock[] = [{ type: 'text', box: [0, 0, 10, 10], text: 'Treść' }];
const readPage = (page: number) => ({ page, ok: true, status: 'read' as const, blocks });
const image = (page: number, size = 10): PageImage => ({ page, image: 'x'.repeat(size) });

/** Udawany serwer: zapisuje wysłane paczki i odpowiada tym, co poda "reply". */
function fakeServer(reply: (pages: PageImage[]) => OcrResponse | Promise<OcrResponse>) {
  const sent: number[][] = [];
  const post = async (pages: PageImage[]) => {
    sent.push(pages.map(({ page }) => page));
    return reply(pages);
  };
  return { sent, post };
}

const all = (pages: PageImage[]): OcrResponse => ({
  pages: pages.map(({ page }) => readPage(page)),
});
const live = () => new AbortController().signal;

describe('createOcrPacks', () => {
  it('pełna paczka wychodzi od razu, niepełna dopiero na końcu; każda strona raz', async () => {
    const server = fakeServer(all);
    const packs = createOcrPacks(server.post, live(), 3);
    for (let page = 1; page <= 3; page++) packs.add(image(page));
    // Trzecia strona dopełniła paczkę: poszła, zanim narysowano czwartą.
    expect(server.sent).toEqual([[1, 2, 3]]);
    for (let page = 4; page <= 7; page++) packs.add(image(page));
    const { reads } = await packs.finish();
    expect(server.sent).toEqual([[1, 2, 3], [4, 5, 6], [7]]);
    expect([...reads.keys()]).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect([...reads.values()].every((read) => Array.isArray(read))).toBe(true);
  });

  it('dzieli paczkę także wtedy, gdy obrazy są duże', async () => {
    const server = fakeServer(all);
    const packs = createOcrPacks(server.post, live(), 15, 100);
    [60, 60, 30, 200, 5].forEach((size, index) => packs.add(image(index + 1, size)));
    await packs.finish();
    expect(server.sent).toEqual([[1], [2, 3], [4], [5]]);
  });

  it('awaria jednej paczki oznacza tylko jej strony jako nieodczytane', async () => {
    const server = fakeServer((pages) => {
      if (pages[0].page === 3) throw new ApiError('NETWORK', 'brak sieci');
      return all(pages);
    });
    const packs = createOcrPacks(server.post, live(), 2);
    for (let page = 1; page <= 5; page++) packs.add(image(page));
    const { reads } = await packs.finish();
    expect(reads.get(3)).toBe('failed');
    expect(reads.get(4)).toBe('failed');
    expect(Array.isArray(reads.get(1))).toBe(true);
    expect(Array.isArray(reads.get(5))).toBe(true);
  });

  it('strona pominięta w odpowiedzi zostaje nieodczytana, nie "pusta"', async () => {
    const server = fakeServer((pages) => ({ pages: [readPage(pages[0].page)] }));
    const packs = createOcrPacks(server.post, live(), 2);
    packs.add(image(1));
    packs.add(image(2));
    const { reads } = await packs.finish();
    expect(reads.get(2)).toBe('failed');
  });

  it('odrzuca wynik pod numerem strony spoza paczki albo podanym dwa razy', async () => {
    const server = fakeServer(() => ({ pages: [readPage(1), readPage(1), readPage(9)] }));
    const packs = createOcrPacks(server.post, live(), 2);
    packs.add(image(1));
    packs.add(image(2));
    const { reads } = await packs.finish();
    expect(reads.get(1)).toBe('failed');
    expect(reads.get(2)).toBe('failed');
    expect(reads.has(9)).toBe(false);
  });

  it('wyczerpany limit żądań przerywa analizę błędem z serwera', async () => {
    const limited = new ApiError('RATE_LIMITED', 'Zbyt wiele analiz.');
    const server = fakeServer(() => {
      throw limited;
    });
    const packs = createOcrPacks(server.post, live(), 1);
    packs.add(image(1));
    await expect(packs.finish()).rejects.toBe(limited);
  });

  it('po rezygnacji użytkownika nie oddaje wyniku', async () => {
    const control = new AbortController();
    const server = fakeServer((pages) => {
      control.abort();
      return all(pages);
    });
    const packs = createOcrPacks(server.post, control.signal, 1);
    packs.add(image(1));
    await expect(packs.finish()).rejects.toThrow();
  });

  it('zbiera pomiar z serwera: najdłuższą kolejkę i najdłuższą rozmowę z usługą', async () => {
    const server = fakeServer((pages) => ({
      ...all(pages),
      timing: { queueMs: pages[0].page * 10, packMs: 500, singleMs: pages[0].page, retried: 0 },
    }));
    const packs = createOcrPacks(server.post, live(), 1);
    packs.add(image(1));
    packs.add(image(2));
    const { timing } = await packs.finish();
    expect(timing).toMatchObject({ queue: 20, service: 502, measured: true });
  });
});
