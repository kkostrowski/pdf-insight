import { describe, expect, it } from 'vitest';
import { cleanOcrText, parseDeepseekBlocks } from './deepseekOcr';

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
