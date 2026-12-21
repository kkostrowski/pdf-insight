import type { OcrBlock, PageSource } from '../../shared/schema';
import type { MergedPage, NativePage } from './types';

// Łączenie dwóch odczytów tej samej strony:
//  - tekst z pliku PDF ma dokładne litery i cyfry, ale może zawierać treść niewidoczną na stronie,
//  - OCR widzi to, co widzi człowiek: układ strony, kolejność czytania, tabele, skany.
// Zasada: OCR mówi, GDZIE są bloki i w jakiej kolejności; LITERY bierzemy z PDF.

/** Margines dopasowania położenia (w skali 0–1000): prostokąty z OCR nie są co do piksela. */
const TOLERANCE = 6;

/** Zamienia tekst na listę słów małymi literami, bez interpunkcji. Służy do porównań. */
export function words(text: string): string[] {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

/**
 * Liczy, ile razy w tekście występuje każda grupa cyfr ("148 200,00" to grupy 148, 200, 00).
 * normalize('NFKC') zamienia cyfry w indeksie górnym (¹ przy przypisie) na zwykłe,
 * żeby odnośnik przypisu nie wyglądał na różnicę między odczytami.
 */
function digitGroups(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const group of text.normalize('NFKC').match(/\d+/g) ?? []) {
    counts.set(group, (counts.get(group) ?? 0) + 1);
  }
  return counts;
}

/**
 * Porównuje cyfry w dwóch odczytach tej samej treści.
 * Zwraca null, gdy są zgodne, albo opis różnicy. Różnica jednej cyfry (148 200 i 148 300)
 * daje ostrzeżenie, mimo że teksty są niemal identyczne.
 */
export function digitDiff(nativeText: string, imageText: string): string | null {
  const native = digitGroups(nativeText);
  const image = digitGroups(imageText);
  const onlyNative: string[] = [];
  const onlyImage: string[] = [];
  for (const [group, count] of native) if ((image.get(group) ?? 0) < count) onlyNative.push(group);
  for (const [group, count] of image) if ((native.get(group) ?? 0) < count) onlyImage.push(group);
  if (onlyNative.length === 0 && onlyImage.length === 0) return null;
  const parts: string[] = [];
  if (onlyNative.length > 0)
    parts.push(`tylko w tekście PDF: ${onlyNative.slice(0, 6).join(', ')}`);
  if (onlyImage.length > 0) parts.push(`tylko na obrazie: ${onlyImage.slice(0, 6).join(', ')}`);
  return parts.join('; ');
}

/** Czy prostokąt "inner" leży w całości wewnątrz prostokąta "outer". */
function isInside(inner: OcrBlock['box'], outer: OcrBlock['box']): boolean {
  return (
    inner[0] >= outer[0] - TOLERANCE &&
    inner[1] >= outer[1] - TOLERANCE &&
    inner[2] <= outer[2] + TOLERANCE &&
    inner[3] <= outer[3] + TOLERANCE
  );
}

/**
 * Znajduje blok, w którym leży punkt (x, y). Gdy pasuje kilka (blok w bloku),
 * wybiera najmniejszy, czyli najdokładniejszy. Zwraca -1, gdy punkt nie leży w żadnym.
 */
function findBlock(blocks: OcrBlock[], x: number, y: number): number {
  let best = -1;
  let bestArea = Infinity;
  blocks.forEach((block, index) => {
    const [x1, y1, x2, y2] = block.box;
    const inside =
      x >= x1 - TOLERANCE && x <= x2 + TOLERANCE && y >= y1 - TOLERANCE && y <= y2 + TOLERANCE;
    const area = (x2 - x1) * (y2 - y1);
    if (inside && area < bestArea) {
      best = index;
      bestArea = area;
    }
  });
  return best;
}

/** Dodaje do treści bloku etykietę jego rodzaju, żeby model wiedział, co czyta. */
function label(type: OcrBlock['type'], content: string): string {
  if (type === 'header') return `[page header] ${content}`;
  if (type === 'footer') return `[page footer] ${content}`;
  if (type === 'title') return `## ${content}`;
  if (type === 'table') return `[table]\n${content}`;
  if (type === 'footnote') return `[footnote] ${content}`;
  if (type === 'image') return `[image text] ${content}`;
  return content;
}

/**
 * Łączy tekst z PDF z odczytem OCR jednej strony.
 *
 * 1. Każdy kawałek tekstu z PDF trafia do bloku OCR, w którego prostokącie leży.
 *    Wewnątrz bloku zostaje kolejność i odstępy z PDF (inaczej słowa by się rozpadały).
 * 2. Bloki wypisujemy w kolejności OCR, czyli tak, jak czyta się stronę.
 * 3. Kawałki spoza wszystkich bloków sprawdzamy drugim sygnałem: czy ich słowa są w OCR.
 *    Tekst, który jest w pliku, a nie ma go ani w żadnym bloku, ani w odczycie obrazu,
 *    jest niewidoczny dla człowieka. Pomijamy go i liczymy. Nie patrzymy przy tym na
 *    treść ani rozmiar czcionki, więc reguła nie jest pisana pod jeden dokument.
 * 4. Bloki bez tekstu z PDF (skan, tekst w obrazku) bierzemy z OCR.
 */
export function mergePage(native: NativePage, ocrBlocks: OcrBlock[] | null): MergedPage {
  const nativeText = native.pieces
    .map((piece) => piece.str + (piece.eol ? '\n' : ''))
    .join('')
    .trim();
  const blocks = ocrBlocks ?? [];

  // Brak odczytu z OCR (strony nie wysłano albo OCR zawiódł): zostaje sam tekst z PDF.
  if (blocks.length === 0) {
    return {
      page: native.page,
      text: nativeText,
      source: 'text',
      compared: false,
      hiddenLines: 0,
      numberDiff: null,
    };
  }

  // Krok 1: rozkładamy kawałki tekstu z PDF do bloków.
  const parts: string[][] = blocks.map(() => []);
  const loose: string[] = [];
  let target: string[] | null = null;
  for (const piece of native.pieces) {
    const chunk = piece.str + (piece.eol ? '\n' : '');
    if (!piece.str.trim()) {
      target?.push(chunk); // spacja lub koniec wiersza: idzie tam, gdzie poprzedni kawałek
      continue;
    }
    const index = findBlock(blocks, piece.x, piece.y);
    target = index >= 0 ? parts[index] : loose;
    target.push(chunk);
  }

  // Krok 3: wiersze spoza bloków. Widoczne zostają, niewidoczne pomijamy.
  const imageWords = new Set(words(blocks.map((block) => block.text).join(' ')));
  const visibleLoose: string[] = [];
  let hiddenLines = 0;
  for (const line of loose.join('').split('\n')) {
    const lineWords = words(line);
    if (lineWords.length === 0) continue;
    const seen = lineWords.filter((word) => imageWords.has(word)).length / lineWords.length;
    if (seen >= 0.5) visibleLoose.push(line.trim());
    else if (lineWords.length >= 3) hiddenLines += 1;
    // krótszy fragment, którego nie widać na obrazie, pomijamy bez ostrzeżenia
  }

  // Kroki 2 i 4: składamy tekst strony w kolejności bloków.
  const output: string[] = [];
  let fromNative = 0;
  let fromImage = 0;
  let comparedNative = '';
  let comparedImage = '';
  blocks.forEach((block, index) => {
    const own = parts[index].join('').trim();
    if (own) {
      fromNative += 1;
      comparedNative += ` ${own}`;
      comparedImage += ` ${block.text}`;
      output.push(label(block.type, own));
      return;
    }
    // Blok-pojemnik (np. lista), którego treść trafiła już do mniejszych bloków w środku.
    const isContainer = blocks.some(
      (other, otherIndex) =>
        otherIndex !== index && parts[otherIndex].length > 0 && isInside(other.box, block.box),
    );
    if (block.text && !isContainer) {
      fromImage += 1;
      output.push(label(block.type, block.text));
    }
  });
  if (visibleLoose.length > 0) output.push(visibleLoose.join('\n'));

  const source: PageSource = fromImage === 0 ? 'text' : fromNative === 0 ? 'image' : 'mixed';
  return {
    page: native.page,
    text: output.join('\n'),
    source,
    compared: true,
    hiddenLines,
    numberDiff: fromNative > 0 ? digitDiff(comparedNative, comparedImage) : null,
  };
}

/**
 * Wybiera strony do OCR. Gdy dokument mieści się w limicie, bierzemy wszystkie.
 * Gdy jest dłuższy: najpierw strony bez tekstu (skany), potem kolejne od początku.
 */
export function chooseOcrPages(pages: NativePage[], limit: number): number[] {
  if (pages.length <= limit) return pages.map((page) => page.page);
  const hasText = (page: NativePage) => page.pieces.some((piece) => piece.str.trim());
  const scans = pages.filter((page) => !hasText(page));
  const rest = pages.filter(hasText);
  return [...scans, ...rest]
    .slice(0, limit)
    .map((page) => page.page)
    .sort((a, b) => a - b);
}
