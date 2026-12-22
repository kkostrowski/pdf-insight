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

  it('strona, której przy poprawnych numerach nie ma na liście, to awaria tylko tej strony', () => {
    const answer = { page_count: 3, pages: [good(0), good(2)] };
    expect(readDeepseekResponse(answer, 3).map((page) => page.status)).toEqual([
      'read',
      'failed',
      'read',
    ]);
  });

  it('strony w odwrotnej kolejności trafiają na swoje miejsca', () => {
    const first = {
      index: 0,
      text: raw('text', [0, 0, 500, 100], 'Pierwsza'),
      finish_reason: 'stop',
    };
    const second = {
      index: 1,
      text: raw('text', [0, 0, 500, 100], 'Druga'),
      finish_reason: 'stop',
    };
    const outcomes = readDeepseekResponse({ page_count: 2, pages: [second, first] }, 2);
    expect(outcomes).toMatchObject([
      { status: 'read', blocks: [{ text: 'Pierwsza' }] },
      { status: 'read', blocks: [{ text: 'Druga' }] },
    ]);
  });

  const allFailed = (count: number) => Array.from({ length: count }, () => ({ status: 'failed' }));
  const unnumbered = { text, finish_reason: 'stop' };

  it('pusta pozycja obok strony bez numeru nie przesuwa tej strony na pierwsze miejsce', () => {
    expect(readDeepseekResponse({ pages: [null, unnumbered] }, 2)).toEqual(allFailed(2));
    // Także z numerem: pusta pozycja znaczy, że lista jest uszkodzona, więc nie ufamy żadnej.
    expect(readDeepseekResponse({ pages: [null, good(1)] }, 2)).toEqual(allFailed(2));
  });

  it('kilka stron bez numerów odrzuca w całości zamiast zgadywać po kolejności', () => {
    expect(readDeepseekResponse({ pages: [unnumbered, unnumbered] }, 2)).toEqual(allFailed(2));
    expect(readDeepseekResponse({ pages: [good(0), unnumbered] }, 2)).toEqual(allFailed(2));
  });

  it('liczba stron w odpowiedzi inna niż wysłana odrzuca całą odpowiedź', () => {
    // Usługa twierdzi, że plik miał 3 strony, a wysłaliśmy 2: numery mogą dotyczyć czegoś innego.
    expect(readDeepseekResponse({ page_count: 3, pages: [good(0), good(1)] }, 2)).toEqual(
      allFailed(2),
    );
    expect(readDeepseekResponse({ page_count: 1, pages: [good(0)] }, 2)).toEqual(allFailed(2));
    // Więcej pozycji niż wysłanych stron.
    expect(readDeepseekResponse({ pages: [good(0), good(1), good(2)] }, 2)).toEqual(allFailed(2));
    expect(readDeepseekResponse({ pages: [good(0), good(0)] }, 1)).toEqual(allFailed(1));
  });

  it('powtórzony numer, numer spoza zakresu i numer zapisany tekstem odrzucają całą odpowiedź', () => {
    expect(readDeepseekResponse({ pages: [good(0), good(0)] }, 2)).toEqual(allFailed(2));
    expect(readDeepseekResponse({ pages: [good(0), good(7)] }, 2)).toEqual(allFailed(2));
    expect(readDeepseekResponse({ pages: [good(0), good(-1)] }, 2)).toEqual(allFailed(2));
    expect(readDeepseekResponse({ pages: [good(0), good(1.5)] }, 2)).toEqual(allFailed(2));
    expect(readDeepseekResponse({ pages: [good(0), { ...good(1), index: '1' }] }, 2)).toEqual(
      allFailed(2),
    );
  });

  it('błąd jednej strony i tekst innego typu niż napis to awaria tylko tej strony', () => {
    const answer = {
      page_count: 3,
      pages: [
        good(0),
        { index: 1, error: { message: 'x' }, text, finish_reason: 'stop' },
        { index: 2, text: { value: 'nie napis' }, finish_reason: 'stop' },
      ],
    };
    expect(readDeepseekResponse(answer, 3).map((page) => page.status)).toEqual([
      'read',
      'failed',
      'failed',
    ]);
  });

  it('jedna strona: numer może być pominięty albo równy 0, inny numer to awaria', () => {
    expect(readDeepseekResponse({ pages: [unnumbered] }, 1)[0].status).toBe('read');
    expect(readDeepseekResponse({ pages: [good(0)] }, 1)[0].status).toBe('read');
    expect(readDeepseekResponse({ pages: [good(1)] }, 1)).toEqual(allFailed(1));
    expect(readDeepseekResponse({ pages: [null] }, 1)).toEqual(allFailed(1));
  });
});
