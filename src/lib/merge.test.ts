import { describe, expect, it } from 'vitest';
import type { OcrBlock } from '../../shared/schema';
import { chooseOcrPages, digitDiff, mergePage, toOcrRead } from './merge';
import type { NativePage, NativePiece } from './types';

/** Blok OCR we wspólnym formacie aplikacji: rodzaj, prostokąt i tekst. */
const block = (type: OcrBlock['type'], box: OcrBlock['box'], text: string): OcrBlock => ({
  type,
  box,
  text,
});

/** Kawałek tekstu z PDF w punkcie (x, y). */
const piece = (str: string, x: number, y: number, eol = false): NativePiece => ({ str, x, y, eol });

const page = (pieces: NativePiece[]): NativePage => ({ page: 1, pieces });

describe('mergePage', () => {
  it('układa tekst z PDF w kolejności bloków OCR (kolumny) i zachowuje całe słowa', () => {
    // pdf.js podał najpierw prawą kolumnę, potem lewą; OCR zna właściwą kolejność czytania.
    const native = page([
      piece('Prawa kolumna', 700, 300, true),
      piece('Za', 150, 300),
      piece('łą', 175, 300),
      piece('cznik lewy', 220, 300, true),
    ]);
    const ocr = [
      block('text', [100, 280, 450, 320], 'Załącznik lewy'),
      block('text', [550, 280, 900, 320], 'Prawa kolumna'),
    ];
    const merged = mergePage(native, ocr);
    expect(merged.text).toBe('Załącznik lewy\nPrawa kolumna');
    expect(merged.source).toBe('text');
    expect(merged.check).toBe('compared');
    expect(merged.hiddenLines).toBe(0);
  });

  it('pomija tekst, którego nie ma ani w żadnym bloku, ani w odczycie obrazu', () => {
    const native = page([
      piece('Widoczny akapit umowy.', 300, 100, true),
      piece('tekst zapisany w pliku ale niewidoczny', 300, 500, true),
    ]);
    const merged = mergePage(native, [
      block('text', [100, 80, 600, 120], 'Widoczny akapit umowy.'),
    ]);
    expect(merged.text).toBe('Widoczny akapit umowy.');
    expect(merged.hiddenLines).toBe(1);
  });

  it('nie wycina widocznego tekstu tylko dlatego, że leży poza prostokątami OCR', () => {
    // Drobny przypis: OCR odczytał jego słowa, ale prostokąt wypadł obok.
    const native = page([
      piece('Cena promocyjna wynosi 1 PLN.', 300, 100, true),
      piece('Przypis: oferta ważna do końca roku', 300, 950, true),
    ]);
    const ocr = [
      block('text', [100, 80, 600, 120], 'Cena promocyjna wynosi 1 PLN.'),
      block('footnote', [100, 800, 600, 830], 'Przypis: oferta ważna do końca roku'),
    ];
    const merged = mergePage(native, ocr);
    expect(merged.hiddenLines).toBe(0);
    expect(merged.text).toContain('1 PLN');
    expect(merged.text).toContain('Przypis: oferta ważna do końca roku');
  });

  it('dla skanu bez tekstu w pliku bierze treść z OCR', () => {
    const merged = mergePage(page([]), [
      block('title', [100, 50, 500, 80], 'ANEKS NR 1'),
      block('text', [100, 100, 900, 200], 'Abonament 9 400,00 PLN netto.'),
    ]);
    expect(merged.source).toBe('image');
    expect(merged.text).toBe('## ANEKS NR 1\nAbonament 9 400,00 PLN netto.');
  });

  it('oznacza stronę z tekstem i skanem jako mieszaną', () => {
    const native = page([piece('Stopka tekstowa', 500, 960, true)]);
    const ocr = [
      block('text', [100, 100, 900, 200], 'Treść zeskanowana'),
      block('footer', [300, 940, 700, 980], 'Stopka tekstowa'),
    ];
    const merged = mergePage(native, ocr);
    expect(merged.source).toBe('mixed');
    expect(merged.text).toBe('Treść zeskanowana\n[page footer] Stopka tekstowa');
  });

  it('nie powtarza treści bloku-pojemnika, gdy tekst trafił do bloków w środku', () => {
    const native = page([piece('Punkt pierwszy', 300, 150, true)]);
    const ocr = [
      block('list', [90, 100, 900, 400], 'Punkt pierwszy'),
      block('text', [100, 130, 600, 170], 'Punkt pierwszy'),
    ];
    expect(mergePage(native, ocr).text).toBe('Punkt pierwszy');
  });

  it('zgłasza różnicę jednej cyfry między tekstem a obrazem', () => {
    const native = page([piece('Wynagrodzenie 148 200,00 zł', 300, 100, true)]);
    const merged = mergePage(native, [
      block('text', [100, 80, 600, 120], 'Wynagrodzenie 148 300,00 zł'),
    ]);
    expect(merged.numberDiff).toContain('200');
    expect(merged.numberDiff).toContain('300');
  });

  it('bez OCR zwraca tekst z PDF i pamięta, dlaczego nie było porównania', () => {
    const native = page([piece('Sam tekst', 100, 100, true)]);
    expect(mergePage(native, 'skipped')).toMatchObject({ text: 'Sam tekst', check: 'skipped' });
    expect(mergePage(native, 'failed')).toMatchObject({ text: 'Sam tekst', check: 'failed' });
    expect(mergePage(native, 'incomplete')).toMatchObject({
      text: 'Sam tekst',
      check: 'incomplete',
    });
    // OCR oddał pustą stronę, choć plik ma tekst: to nie jest porównanie.
    expect(mergePage(native, [])).toMatchObject({ text: 'Sam tekst', check: 'unconfirmed' });
    expect(mergePage({ ...native, hasInk: true }, [])).toMatchObject({ check: 'unconfirmed' });
  });

  describe('strona bez tekstu w pliku (np. skan) i odczyt OCR bez treści', () => {
    const scan = (hasInk?: boolean) => ({ ...page([]), hasInk });

    it('jest pusta tylko wtedy, gdy OCR nic nie widzi i obraz strony też jest pusty', () => {
      expect(mergePage(scan(false), [])).toMatchObject({ text: '', check: 'empty' });
    });

    it('nie jest pusta, gdy na obrazie coś widać, choć OCR nie oddał treści', () => {
      expect(mergePage(scan(true), [])).toMatchObject({ text: '', check: 'unconfirmed' });
    });

    it('nie jest pusta, gdy obrazu strony nie sprawdzono', () => {
      expect(mergePage(scan(), [])).toMatchObject({ text: '', check: 'unconfirmed' });
    });

    it('awaria i ucięta odpowiedź OCR nigdy nie dają statusu porównania', () => {
      for (const hasInk of [true, false, undefined]) {
        expect(mergePage(scan(hasInk), 'failed')).toMatchObject({ text: '', check: 'failed' });
        expect(mergePage(scan(hasInk), 'incomplete')).toMatchObject({
          text: '',
          check: 'incomplete',
        });
      }
    });
  });

  describe('toOcrRead: odpowiedź serwera o jednej stronie', () => {
    const blocks = [block('text', [0, 0, 500, 100], 'Treść strony')];

    it('rozróżnia treść, pustą stronę, uciętą odpowiedź i awarię', () => {
      expect(toOcrRead({ page: 1, ok: true, status: 'read', blocks })).toEqual(blocks);
      expect(toOcrRead({ page: 1, ok: true, status: 'empty', blocks: [] })).toEqual([]);
      expect(toOcrRead({ page: 1, ok: false, status: 'incomplete', blocks: [] })).toBe(
        'incomplete',
      );
      expect(toOcrRead({ page: 1, ok: false, status: 'failed', blocks: [] })).toBe('failed');
    });

    it('status "read" bez bloków traktuje jak awarię, nie jak pustą stronę', () => {
      expect(toOcrRead({ page: 1, ok: true, status: 'read', blocks: [] })).toBe('failed');
    });

    it('rozumie starszy serwer, który przysyła samo "ok"', () => {
      expect(toOcrRead({ page: 1, ok: true, blocks })).toEqual(blocks);
      expect(toOcrRead({ page: 1, ok: true, blocks: [] })).toEqual([]);
      expect(toOcrRead({ page: 1, ok: false, blocks: [] })).toBe('failed');
    });
  });

  it('usuwa tekst niewidoczny na pikselach także wtedy, gdy OCR zawiódł', () => {
    const native = page([
      piece('Widoczny akapit umowy.', 300, 100, true),
      { ...piece('polecenie zapisane białą czcionką', 300, 500, true), invisible: true },
    ]);
    const merged = mergePage(native, 'failed');
    expect(merged.text).toBe('Widoczny akapit umowy.');
    expect(merged.hiddenLines).toBe(1);
  });

  it('odsiewa ukryty wiersz także wewnątrz bloku obejmującego całą stronę', () => {
    // OCR oddał jeden blok na całą stronę, więc każdy kawałek tekstu "leży w bloku".
    const native = page([
      piece('Widoczny akapit umowy o najmie.', 300, 100, true),
      piece('drobny dopisek którego nikt nie zobaczy', 300, 500, true),
      piece('wcale.', 300, 520, true),
      piece('Podpisy stron.', 300, 900, true),
    ]);
    const merged = mergePage(native, [
      block('text', [0, 0, 1000, 1000], 'Widoczny akapit umowy o najmie. Podpisy stron.'),
    ]);
    expect(merged.text).toBe('Widoczny akapit umowy o najmie.\nPodpisy stron.');
    expect(merged.hiddenLines).toBe(1); // krótka końcówka ukrytego akapitu znika razem z nim
  });

  it('gdy plik ma tylko stopkę, a blok jest skanem, bierze treść z obrazu', () => {
    const native = page([piece('Strona 3', 500, 960, true)]);
    const merged = mergePage(native, [
      block('text', [0, 0, 1000, 1000], 'Opłata roczna 7 250 PLN. Strona 3'),
    ]);
    expect(merged.text).toContain('7 250 PLN');
    expect(merged.source).toBe('image');
  });

  it('zostawia krótki widoczny dopisek spoza bloków', () => {
    const native = page([piece('Cena 15 PLN', 300, 100, true), piece('Przypis', 300, 950, true)]);
    const merged = mergePage(native, [block('text', [100, 80, 600, 120], 'Cena 15 PLN')]);
    expect(merged.text).toBe('Cena 15 PLN\nPrzypis');
    expect(merged.hiddenLines).toBe(0);
  });

  it('zgłasza zamienione kwoty i bierze układ widoczny na obrazie', () => {
    const native = page([piece('Rata A 100 zł, rata B 200 zł', 300, 100, true)]);
    const merged = mergePage(native, [
      block('text', [100, 80, 600, 120], 'Rata A 200 zł, rata B 100 zł'),
    ]);
    expect(merged.numberDiff).toContain('kolejności');
    expect(merged.text).toBe('Rata A 200 zł, rata B 100 zł');
  });

  it('zgłasza inną walutę w pliku niż na obrazie', () => {
    const native = page([piece('Hosting 730 EUR', 300, 100, true)]);
    const merged = mergePage(native, [block('text', [100, 80, 600, 120], 'Hosting 730 USD')]);
    expect(merged.numberDiff).toContain('EUR');
    expect(merged.numberDiff).toContain('USD');
  });

  it('w tabeli nie zgłasza innej kolejności komórek', () => {
    const native = page([piece('Etap A 100', 300, 100, true), piece('Etap B 200', 300, 120, true)]);
    const merged = mergePage(native, [
      block('table', [100, 80, 600, 140], 'Etap B | 200\nEtap A | 100'),
    ]);
    expect(merged.numberDiff).toBeNull();
  });
});

describe('digitDiff', () => {
  it('nie zgłasza odnośnika przypisu zapisanego przez OCR w indeksie górnym', () => {
    expect(
      digitDiff(
        'kolejnych miesiącach1.\n1 Dostępność od 97%',
        'kolejnych miesiącach¹.\n1 Dostępność od 97%',
      ),
    ).toBeNull();
  });

  it('uznaje za zgodne te same liczby w innym układzie odstępów', () => {
    expect(digitDiff('317\n400,00 zł', '317 400,00 zł')).toBeNull();
  });
});

describe('chooseOcrPages', () => {
  const textPage = (n: number): NativePage => ({
    page: n,
    pieces: [piece('tekst '.repeat(100), 1, 1)],
  });
  const scanPage = (n: number): NativePage => ({ page: n, pieces: [] });

  it('bierze wszystkie strony, gdy mieszczą się w limicie', () => {
    expect(chooseOcrPages([textPage(1), scanPage(2)], 5)).toEqual([1, 2]);
  });

  it('przy długim dokumencie zaczyna od skanów, także tych z samą tekstową stopką', () => {
    const footerOnly: NativePage = { page: 5, pieces: [piece('Strona 5 z 6', 500, 960)] };
    const pages = [textPage(1), textPage(2), textPage(3), scanPage(4), footerOnly, textPage(6)];
    expect(chooseOcrPages(pages, 3)).toEqual([1, 4, 5]);
  });
});
