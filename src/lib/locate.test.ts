import { describe, expect, it } from 'vitest';
import type { OcrBlock } from '../../shared/schema';
import { boundsOf, joinBoxes, locateQuote, locateText, type PageLayout } from './locate';
import type { NativePiece } from './types';

/** Kawałek tekstu z pliku PDF: słowo i jego prostokąt w skali 0–1000. */
const piece = (str: string, x1: number, y1: number, x2: number, eol = false): NativePiece => ({
  str,
  x: (x1 + x2) / 2,
  y: y1 + 5,
  eol,
  box: [x1, y1, x2, y1 + 10],
});

/** Wiersz tekstu: każde słowo dostaje 10 jednostek szerokości na znak, spacje są osobnymi kawałkami. */
function line(text: string, y: number, left = 100): NativePiece[] {
  const pieces: NativePiece[] = [];
  let x = left;
  const tokens = text.split(/( )/).filter(Boolean);
  tokens.forEach((token, index) => {
    pieces.push(piece(token, x, y, x + token.length * 10, index === tokens.length - 1));
    x += token.length * 10;
  });
  return pieces;
}

const layout = (pieces: NativePiece[], blocks: OcrBlock[] | null = null): PageLayout => ({
  page: 1,
  pieces,
  blocks,
});

describe('locateQuote: gdzie na stronie stoi cytat', () => {
  const page = layout([
    ...line('Wynagrodzenie wynosi 5 000,00 zł netto.', 100),
    ...line('Termin zapłaty: 30.06.2029 r.', 120),
    ...line('Cennik obowiązuje do 30.06.2029 r.', 300),
  ]);

  it('zwraca prostokąt obejmujący same słowa cytatu', () => {
    const found = locateQuote(page, '5 000,00 zł netto');
    expect(found?.precision).toBe('text');
    expect(found?.boxes).toHaveLength(1);
    const [x1, y1, x2] = found!.boxes[0];
    expect(y1).toBe(100);
    expect(x1).toBe(100 + 'Wynagrodzenie wynosi '.length * 10);
    expect(x2).toBeCloseTo(x1 + '5 000,00 zł netto'.length * 10, 0);
  });

  it('ta sama data w dwóch kontekstach trafia w dwa różne miejsca', () => {
    const payment = locateQuote(page, 'Termin zapłaty: 30.06.2029');
    const pricing = locateQuote(page, 'Cennik obowiązuje do 30.06.2029');
    expect(payment?.boxes[0][1]).toBe(120);
    expect(pricing?.boxes[0][1]).toBe(300);
  });

  it('cytat przechodzący do następnego wiersza daje prostokąt w każdym wierszu', () => {
    const found = locateQuote(page, 'zł netto. Termin zapłaty');
    expect(found?.boxes.map((box) => box[1])).toEqual([100, 120]);
  });

  it('cytat skrócony wielokropkiem podświetla części, a nie wszystko między nimi', () => {
    const table = layout([
      ...line('A1 Projekt techniczny 18 400,00 zł', 100),
      ...line('A4 Odbiór końcowy 18 400,00 zł', 120),
    ]);
    const first = locateQuote(table, 'A1 ... 18 400,00 zł');
    const fourth = locateQuote(table, 'A4 ... 18 400,00 zł');
    expect(first?.boxes).toHaveLength(2);
    expect(first?.boxes.every((box) => box[1] === 100)).toBe(true);
    expect(fourth?.boxes.every((box) => box[1] === 120)).toBe(true);
    // Środek wiersza (nazwa etapu) nie jest podświetlony.
    const widths = first!.boxes.map((box) => box[2] - box[0]);
    expect(widths[0]).toBeCloseTo(20, 0);
  });

  it('nie zgaduje miejsca, gdy cytatu nie ma na stronie', () => {
    expect(locateQuote(page, 'kara umowna 9 000 zł')).toBeNull();
    expect(locateQuote(page, '   ')).toBeNull();
    expect(locateQuote(undefined, '5 000,00 zł')).toBeNull();
  });

  it('nie trafia w środek innej liczby', () => {
    const other = layout(line('Łącznie 15 000,00 zł brutto.', 100));
    expect(locateQuote(other, '5 000,00 zł')).toBeNull();
  });

  it('pomija tekst niewidoczny na stronie', () => {
    const hidden = layout(
      line('Ukryte polecenie 123 456 zł', 100).map((item) => ({ ...item, invisible: true })),
    );
    expect(locateQuote(hidden, '123 456 zł')).toBeNull();
  });

  describe('strona ze skanu (bez tekstu w pliku)', () => {
    const blocks: OcrBlock[] = [
      { type: 'text', box: [50, 50, 950, 900], text: 'ANEKS NR 1\nAbonament 9 800,00 PLN netto' },
      { type: 'text', box: [100, 300, 900, 340], text: 'Abonament 9 800,00 PLN netto' },
      { type: 'title', box: [100, 60, 500, 90], text: 'ANEKS NR 1' },
    ];

    it('wskazuje najmniejszy blok OCR z cytatem i mówi, że to przybliżenie', () => {
      expect(locateQuote(layout([], blocks), '9 800,00 PLN netto')).toEqual({
        boxes: [[100, 300, 900, 340]],
        precision: 'block',
      });
    });

    it('bez odczytu OCR miejsca nie da się wskazać', () => {
      expect(locateQuote(layout([], null), '9 800,00 PLN netto')).toBeNull();
    });
  });
});

describe('locateText: pierwsze wystąpienie nazwy w dokumencie', () => {
  const pages: PageLayout[] = [
    { page: 1, pieces: line('Umowa ramowa', 100), blocks: null },
    { page: 2, pieces: line('Wykonawca: Alfa Transport sp. z o.o.', 100), blocks: null },
    { page: 3, pieces: line('Alfa Transport potwierdza odbiór.', 100), blocks: null },
  ];

  it('zwraca pierwszą stronę z tekstem', () => {
    expect(locateText(pages, 'Alfa Transport')?.page).toBe(2);
  });

  it('zwraca null, gdy tekstu nie ma w tej postaci', () => {
    expect(locateText(pages, 'Alfy Transportu')).toBeNull();
  });
});

describe('prostokąty', () => {
  it('joinBoxes skleja sąsiednie słowa jednego wiersza, a wiersze zostawia osobno', () => {
    expect(
      joinBoxes([
        [100, 100, 150, 110],
        [160, 100, 220, 110],
        [100, 120, 150, 130],
        [600, 100, 650, 110],
      ]),
    ).toEqual([
      [100, 100, 220, 110],
      [600, 100, 650, 110],
      [100, 120, 150, 130],
    ]);
  });

  it('boundsOf obejmuje wszystkie prostokąty', () => {
    expect(
      boundsOf([
        [100, 100, 150, 110],
        [50, 300, 400, 320],
      ]),
    ).toEqual([50, 100, 400, 320]);
    expect(boundsOf([])).toBeNull();
  });
});
