import { describe, expect, it } from 'vitest';
import { cleanOcrText, parseDeepseekBlocks, readDeepseekResponse } from './deepseekOcr';

/** Buduje blok w surowym formacie zwracanym przez DeepSeek. */
const raw = (type: string, box: number[], text: string) =>
  `<｜ref｜>${type}<｜/ref｜><｜box｜>[[${box.join(',')}]]<｜/box｜> ${text}\n`;

describe('parseDeepseekBlocks: tłumaczenie odpowiedzi dostawcy na wspólny format', () => {
  it('czyta rodzaj, położenie i tekst bloków', () => {
    const blocks = parseDeepseekBlocks(
      raw('title', [100, 50, 500, 80], 'ANEKS NR 1') +
        raw('text', [100, 100, 900, 200], 'Treść akapitu.'),
    );
    expect(blocks).toEqual([
      { type: 'title', box: [100, 50, 500, 80], text: 'ANEKS NR 1' },
      { type: 'text', box: [100, 100, 900, 200], text: 'Treść akapitu.' },
    ]);
  });

  it('zamienia nazwy bloków dostawcy na rodzaje aplikacji', () => {
    const blocks = parseDeepseekBlocks(
      raw('page_footnote', [0, 900, 500, 920], 'Przypis') +
        raw('table_caption', [0, 100, 500, 120], 'Tabela 1') +
        raw('cos_nowego', [0, 200, 500, 220], 'Nieznany rodzaj'),
    );
    expect(blocks.map((block) => block.type)).toEqual(['footnote', 'caption', 'other']);
  });

  it('tekst bez znaczników bloków oddaje jako jeden blok na całą stronę', () => {
    expect(parseDeepseekBlocks('Sam tekst strony')).toEqual([
      { type: 'text', box: [0, 0, 1000, 1000], text: 'Sam tekst strony' },
    ]);
  });

  it('pusta odpowiedź to brak bloków (serwer ponowi próbę)', () => {
    expect(parseDeepseekBlocks('  \n ')).toEqual([]);
  });
});

describe('cleanOcrText', () => {
  it('zamienia tabelę HTML na wiersze tekstu', () => {
    const html =
      '<table><tr><td>Etap</td><td>Kwota</td></tr><tr><td>E1</td><td>19 800,00 zł</td></tr></table>';
    expect(cleanOcrText(html)).toBe('Etap | Kwota\nE1 | 19 800,00 zł');
  });

  it('upraszcza odnośnik przypisu zapisany w notacji matematycznej', () => {
    expect(cleanOcrText('\\( ^{1} \\) Dostępność liczona od 97%')).toBe(
      '1 Dostępność liczona od 97%',
    );
  });
});

describe('readDeepseekResponse: wynik każdej wysłanej strony', () => {
  const text = raw('text', [0, 0, 500, 100], 'Treść strony');
  const good = (index: number) => ({ index, text, finish_reason: 'stop' });

  it('odczytana strona ma treść', () => {
    const [page] = readDeepseekResponse({ page_count: 1, pages: [good(0)] }, 1);
    expect(page).toMatchObject({ status: 'read', blocks: [{ text: 'Treść strony' }] });
  });

  it('błąd w odpowiedzi z kodem 200 to awaria, nie pusta strona', () => {
    const error = { error: { message: 'timeout', code: 'gateway_timeout_error' } };
    expect(readDeepseekResponse(error, 1)).toEqual([{ status: 'failed' }]);
    // Błąd wygrywa, nawet gdy obok jest lista stron.
    expect(readDeepseekResponse({ error: 'x', pages: [good(0)] }, 1)).toEqual([
      { status: 'failed' },
    ]);
  });

  it('ucięty tekst strony to wynik niepełny, którego treści nie używamy', () => {
    const cut = { pages: [{ index: 0, text: 'Początek stro', finish_reason: 'length' }] };
    expect(readDeepseekResponse(cut, 1)).toEqual([{ status: 'incomplete' }]);
  });

  it('pustą stroną jest tylko poprawnie zakończona strona bez tekstu', () => {
    const empty = { pages: [{ index: 0, text: ' \n', finish_reason: 'stop' }] };
    expect(readDeepseekResponse(empty, 1)).toEqual([{ status: 'empty' }]);
  });

  it('brak strony, brak listy stron i nieznane zakończenie to awaria', () => {
    expect(readDeepseekResponse({ pages: [] }, 1)).toEqual([{ status: 'failed' }]);
    expect(readDeepseekResponse({}, 1)).toEqual([{ status: 'failed' }]);
    expect(readDeepseekResponse(null, 1)).toEqual([{ status: 'failed' }]);
    expect(readDeepseekResponse({ pages: [{ index: 0, text }] }, 1)).toEqual([
      { status: 'failed' },
    ]);
  });

  it('strony pliku wielostronicowego układa według pola "index", nie kolejności', () => {
    const answer = { page_count: 3, pages: [good(2), good(0), good(1)] };
    const statuses = readDeepseekResponse(answer, 3).map((page) => page.status);
    expect(statuses).toEqual(['read', 'read', 'read']);
  });

  it('każda strona ma własny wynik: jedna ucięta nie psuje pozostałych', () => {
    const answer = {
      pages: [good(0), { index: 1, text: 'ucięt', finish_reason: 'length' }, good(2)],
    };
    expect(readDeepseekResponse(answer, 3).map((page) => page.status)).toEqual([
      'read',
      'incomplete',
      'read',
    ]);
  });

  it('brakująca strona to awaria tej strony', () => {
    const answer = { page_count: 2, pages: [good(0), good(2)] };
    expect(readDeepseekResponse(answer, 3).map((page) => page.status)).toEqual([
      'read',
      'failed',
      'read',
    ]);
  });

  it('powtórzony numer i numer spoza zakresu nie są przypisywane żadnej stronie', () => {
    const answer = { pages: [good(0), good(0), good(7), good(-1), { ...good(1), index: '1' }] };
    expect(readDeepseekResponse(answer, 2)).toEqual([{ status: 'failed' }, { status: 'failed' }]);
  });

  it('odpowiedź bez pola "index" czyta po kolei', () => {
    const answer = { pages: [{ text, finish_reason: 'stop' }] };
    expect(readDeepseekResponse(answer, 1)[0].status).toBe('read');
  });
});
