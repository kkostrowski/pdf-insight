import type { OcrBlock } from '../../shared/schema';
import type { NativePiece } from './types';
import { findQuotes } from './verify';

// Położenie cytatu na stronie dokumentu, potrzebne do podświetlenia w podglądzie PDF.
// Cytat jest tekstem; podgląd potrzebuje prostokątów. Tłumaczymy jedno na drugie tym samym
// dopasowaniem, którym aplikacja potwierdza cytaty (findQuotes), więc podświetlenie nigdy
// nie pokazuje miejsca, którego kontrola nie znalazła. Nie łączymy niczego po samej liczbie.

/** Prostokąt [x1, y1, x2, y2] w skali 0–1000 od lewego górnego rogu strony. */
export type Box = [number, number, number, number];

/**
 * To, co po analizie zostaje w pamięci o jednej stronie: widoczne kawałki tekstu z pliku
 * (z prostokątami) i bloki OCR. Dane żyją tylko do zamknięcia wyniku; nie trafiają do
 * historii ani do pliku JSON.
 */
export interface PageLayout {
  page: number;
  pieces: NativePiece[];
  /** Bloki OCR albo null, gdy strony nie udało się odczytać z obrazu. */
  blocks: OcrBlock[] | null;
}

/**
 * Znalezione miejsce cytatu.
 * precision "text": prostokąty obejmują same słowa cytatu (tekst z pliku PDF).
 * precision "block": znany jest tylko blok strony, w którym OCR odczytał cytat (skan),
 * więc podświetlamy cały blok i mówimy o tym użytkownikowi.
 */
export interface Located {
  boxes: Box[];
  precision: 'text' | 'block';
}

/** Największa przerwa w poziomie (w skali 0–1000) między prostokątami łączonymi w jeden. */
const JOIN_GAP = 14;

/**
 * Skleja tekst strony z kawałków dokładnie tak, jak robi to łączenie odczytów (mergePage),
 * i pamięta dla każdego znaku, z którego kawałka i z którego jego miejsca pochodzi.
 */
function textWithOwners(pieces: NativePiece[]) {
  let text = '';
  const owner: number[] = [];
  const within: number[] = [];
  const lengths: number[] = [];
  pieces.forEach((piece, index) => {
    const str = piece.str.normalize('NFKC');
    lengths.push(str.length);
    for (let at = 0; at < str.length; at++) {
      owner.push(index);
      within.push(at);
    }
    text += str;
    if (piece.eol) {
      text += '\n';
      owner.push(-1);
      within.push(0);
    }
  });
  return { text, owner, within, lengths };
}

/**
 * Wycina z prostokąta kawałka część odpowiadającą znakom od "from" do "to" (wyłącznie).
 * Zakładamy równą szerokość znaków: to przybliżenie, ale w obrębie jednego słowa wystarcza.
 * Kawałek wyraźnie wyższy niż szerszy (tekst pionowy) podświetlamy w całości.
 */
function slice(box: Box, length: number, from: number, to: number): Box {
  const [x1, y1, x2, y2] = box;
  if (length <= 1 || y2 - y1 > x2 - x1) return box;
  const width = x2 - x1;
  return [x1 + (width * from) / length, y1, x1 + (width * to) / length, y2];
}

/** Łączy prostokąty leżące w jednym wierszu tuż obok siebie, żeby podświetlenie było ciągłe. */
export function joinBoxes(boxes: Box[]): Box[] {
  const sorted = [...boxes].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  const joined: Box[] = [];
  for (const box of sorted) {
    const last = joined[joined.length - 1];
    const sameLine =
      last !== undefined &&
      Math.min(last[3], box[3]) - Math.max(last[1], box[1]) >
        0.5 * Math.min(last[3] - last[1], box[3] - box[1]);
    if (last && sameLine && box[0] - last[2] <= JOIN_GAP && box[0] >= last[0]) {
      last[1] = Math.min(last[1], box[1]);
      last[2] = Math.max(last[2], box[2]);
      last[3] = Math.max(last[3], box[3]);
    } else {
      joined.push([...box]);
    }
  }
  return joined;
}

/** Prostokąty znaków od "start" do "end" w tekście sklejonym przez textWithOwners. */
function boxesOf(
  pieces: NativePiece[],
  map: ReturnType<typeof textWithOwners>,
  start: number,
  end: number,
): Box[] {
  const ranges = new Map<number, { from: number; to: number }>();
  for (let at = start; at < end; at++) {
    const index = map.owner[at];
    if (index === undefined || index < 0) continue;
    const range = ranges.get(index);
    if (range) range.to = map.within[at] + 1;
    else ranges.set(index, { from: map.within[at], to: map.within[at] + 1 });
  }
  const boxes: Box[] = [];
  for (const [index, { from, to }] of ranges) {
    const piece = pieces[index];
    if (piece.box && piece.str.trim()) boxes.push(slice(piece.box, map.lengths[index], from, to));
  }
  return boxes;
}

/**
 * Szuka cytatu na stronie i zwraca prostokąty do podświetlenia.
 * Najpierw w tekście z pliku PDF (dokładnie, co do słowa). Gdy tam go nie ma, bo treść strony
 * pochodzi ze skanu, w blokach OCR: wtedy wynikiem jest najmniejszy blok zawierający cytat.
 * null oznacza, że miejsca nie da się wskazać. Podgląd pokazuje wtedy samą stronę i cytat,
 * bez zgadywanego prostokąta.
 */
export function locateQuote(
  layout: PageLayout | undefined,
  quote: string,
  occurrence = 0,
): Located | null {
  if (!layout || !quote.trim()) return null;
  const pieces = layout.pieces.filter((piece) => !piece.invisible);
  const map = textWithOwners(pieces);
  const match = findQuotes(map.text, quote)[occurrence];
  if (match) {
    const spans = match.parts ?? [match];
    const boxes = spans.flatMap((span) => joinBoxes(boxesOf(pieces, map, span.start, span.end)));
    if (boxes.length > 0) return { boxes, precision: 'text' };
  }

  const area = (block: OcrBlock) => (block.box[2] - block.box[0]) * (block.box[3] - block.box[1]);
  const holders = (layout.blocks ?? []).filter((block) => findQuotes(block.text, quote).length > 0);
  if (holders.length === 0) return null;
  if (occurrence > 0) {
    let index = occurrence;
    for (const block of holders) {
      index -= findQuotes(block.text, quote).length;
      if (index < 0) return { boxes: [block.box], precision: 'block' };
    }
    return null;
  }
  const smallest = holders.reduce((best, block) => (area(block) < area(best) ? block : best));
  return { boxes: [smallest.box], precision: 'block' };
}

/**
 * Szuka zwykłego tekstu (nazwy osoby, firmy, słowa kluczowego) w całym dokumencie
 * i zwraca pierwszą stronę, na której stoi. To wyszukiwanie, a nie dowód: wskazuje
 * pierwsze wystąpienie i tak jest opisywane w podglądzie.
 */
export function locateText(
  layouts: PageLayout[],
  text: string,
): (Located & { page: number }) | null {
  for (const layout of layouts) {
    const found = locateQuote(layout, text);
    if (found) return { ...found, page: layout.page };
  }
  return null;
}

/** Prostokąt obejmujący wszystkie podane; służy do przewinięcia podglądu we właściwe miejsce. */
export function boundsOf(boxes: Box[]): Box | null {
  if (boxes.length === 0) return null;
  return [
    Math.min(...boxes.map((box) => box[0])),
    Math.min(...boxes.map((box) => box[1])),
    Math.max(...boxes.map((box) => box[2])),
    Math.max(...boxes.map((box) => box[3])),
  ];
}
