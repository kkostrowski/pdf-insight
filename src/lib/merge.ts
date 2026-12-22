import type { OcrBlock, OcrPageResult, PageSource } from '../../shared/schema';
import type { MergedPage, NativePage, OcrRead } from './types';
import { currenciesIn } from './verify';

/** Statusy strony, przy których porównanie z obrazem się odbyło. */
export const CHECKED: ReadonlyArray<MergedPage['check']> = ['compared', 'empty'];

// Łączenie dwóch odczytów tej samej strony:
//  - tekst z pliku PDF ma dokładne litery i cyfry, ale może zawierać treść niewidoczną na stronie,
//  - OCR widzi to, co widzi człowiek: układ strony, kolejność czytania, tabele, skany.
// Zasada: OCR mówi, GDZIE są bloki i w jakiej kolejności; LITERY bierzemy z PDF.
// Tam, gdzie oba odczyty się nie zgadzają, wygrywa to, co widać na stronie.

/** Margines dopasowania położenia (w skali 0–1000): prostokąty z OCR nie są co do piksela. */
const TOLERANCE = 6;

/** Od tylu słów brak wiersza na obrazie liczymy jako ukryty tekst. Krótsze bywają pomyłką OCR. */
const MIN_HIDDEN_WORDS = 3;

/** Gdy plik zawiera mniej niż tę część słów widocznych w bloku, blok jest w większości obrazem. */
const MIN_NATIVE_SHARE = 0.6;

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

/** Wszystkie cyfry tekstu jednym ciągiem, w kolejności czytania ("A 100 B 200" to "100200"). */
function digitTrail(text: string): string {
  return (text.normalize('NFKC').match(/\d/g) ?? []).join('');
}

/**
 * Czy oba odczyty nazywają różne waluty (np. plik EUR, obraz USD).
 * Zgłaszamy tylko zamianę: każda strona ma walutę, której nie ma druga. Sam brak waluty
 * w jednym z odczytów bywa pomyłką OCR w jednej literze ("zl" zamiast "zł").
 */
function currencySwap(nativeText: string, imageText: string): string | null {
  const native = currenciesIn(nativeText);
  const image = currenciesIn(imageText);
  const onlyNative = [...native].filter((code) => !image.has(code));
  const onlyImage = [...image].filter((code) => !native.has(code));
  if (onlyNative.length === 0 || onlyImage.length === 0) return null;
  return `waluta w tekście PDF: ${onlyNative.join(', ')}, na obrazie: ${onlyImage.join(', ')}`;
}

/**
 * Odsiewa wiersze, których nie widać na obrazie strony.
 * Wiersz zostaje, gdy OCR odczytał co najmniej połowę jego słów. Krótki wiersz bez pokrycia
 * też zostaje (jedna pomylona litera to dla OCR nic nadzwyczajnego), chyba że stoi tuż
 * za ukrytym wierszem: wtedy jest końcówką tego samego ukrytego akapitu.
 * Nie patrzymy na treść ani rozmiar czcionki, więc reguła nie jest pisana pod jeden dokument.
 */
function screenLines(text: string, imageWords: Set<string>): { kept: string; hidden: number } {
  const kept: string[] = [];
  let hidden = 0;
  let afterHidden = false;
  for (const line of text.split('\n')) {
    const lineWords = words(line);
    if (lineWords.length === 0) continue;
    const seen = lineWords.filter((word) => imageWords.has(word)).length / lineWords.length;
    if (seen < 0.5 && (lineWords.length >= MIN_HIDDEN_WORDS || afterHidden)) {
      if (lineWords.length >= MIN_HIDDEN_WORDS) hidden += 1;
      afterHidden = true;
      continue;
    }
    afterHidden = false;
    kept.push(line.trimEnd());
  }
  return { kept: kept.join('\n').trim(), hidden };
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
 * 0. Kawałki, w których miejscu obraz strony jest pusty (sprawdzone na pikselach przy
 *    rysowaniu), odpadają od razu. To działa także wtedy, gdy OCR zawiedzie.
 * 1. Każdy pozostały kawałek trafia do bloku OCR, w którego prostokącie leży.
 *    Wewnątrz bloku zostaje kolejność i odstępy z PDF (inaczej słowa by się rozpadały).
 * 2. Z każdego bloku i z tekstu spoza bloków odsiewamy wiersze, których OCR nie odczytał:
 *    tekst jest w pliku, ale człowiek go nie widzi. Pomijamy go i liczymy.
 * 3. Dla każdego bloku wybieramy treść: z PDF, gdy oba odczyty się zgadzają; z OCR, gdy plik
 *    ma tylko skrawek tego, co widać (skan ze stopką), albo gdy liczby stoją w innej kolejności.
 * 4. Bloki wypisujemy w kolejności OCR, czyli tak, jak czyta się stronę.
 */
export function mergePage(native: NativePage, ocr: OcrRead): MergedPage {
  // Krok 0. Niewidoczny kawałek zostawia po sobie pusty tekst, żeby nie zgubić końca wiersza.
  const unseen = native.pieces.filter((piece) => piece.invisible);
  const pieces = native.pieces.map((piece) => (piece.invisible ? { ...piece, str: '' } : piece));
  let hiddenLines = unseen
    .map((piece) => piece.str + (piece.eol ? '\n' : ' '))
    .join('')
    .split('\n')
    .filter((line) => words(line).length >= MIN_HIDDEN_WORDS).length;
  const nativeText = pieces
    .map((piece) => piece.str + (piece.eol ? '\n' : ''))
    .join('')
    .trim();

  // Bez treści z OCR zostaje sam tekst z PDF, a strona dostaje status mówiący, dlaczego.
  // "Pusta" jest tylko strona, na której zgadzają się trzy rzeczy: plik nie ma tu tekstu,
  // OCR poprawnie odpowiedział, że nic nie widzi, i obraz strony rzeczywiście jest pusty.
  // OCR czasem oddaje pustą stronę, choć coś na niej jest, więc sama jego odpowiedź nie wystarcza.
  if (typeof ocr === 'string' || ocr.length === 0) {
    const blank = !nativeText && native.hasInk === false;
    return {
      page: native.page,
      text: nativeText,
      source: 'text',
      check: typeof ocr === 'string' ? ocr : blank ? 'empty' : 'unconfirmed',
      hiddenLines,
      numberDiff: null,
    };
  }
  const blocks = ocr;

  // Krok 1: rozkładamy kawałki tekstu z PDF do bloków.
  const parts: string[][] = blocks.map(() => []);
  const loose: string[] = [];
  let target: string[] | null = null;
  for (const piece of pieces) {
    const chunk = piece.str + (piece.eol ? '\n' : '');
    if (!piece.str.trim()) {
      target?.push(chunk); // spacja lub koniec wiersza: idzie tam, gdzie poprzedni kawałek
      continue;
    }
    const index = findBlock(blocks, piece.x, piece.y);
    target = index >= 0 ? parts[index] : loose;
    target.push(chunk);
  }

  // Krok 2: odsiewamy wiersze, których nie ma w odczycie obrazu.
  const imageWords = new Set(words(blocks.map((block) => block.text).join(' ')));
  const screened = [...parts, loose].map((part) => screenLines(part.join(''), imageWords));
  hiddenLines += screened.reduce((sum, part) => sum + part.hidden, 0);
  const own = screened.slice(0, blocks.length).map((part) => part.kept);
  const visibleLoose = screened[blocks.length].kept;

  // Kroki 3 i 4: wybieramy treść każdego bloku i składamy stronę w kolejności bloków.
  const output: string[] = [];
  const diffs: string[] = [];
  let fromNative = 0;
  let fromImage = 0;
  blocks.forEach((block, index) => {
    // Bloki leżące w środku tego bloku (np. punkty wewnątrz listy).
    const inner = blocks.flatMap((other, at) =>
      at !== index && isInside(other.box, block.box) ? [own[at]] : [],
    );
    const useImage = () => {
      fromImage += 1;
      output.push(label(block.type, block.text));
    };
    if (!own[index]) {
      // Blok bez tekstu w pliku: skan albo tekst w obrazku. Blok-pojemnik, którego treść
      // trafiła już do mniejszych bloków w środku, pomijamy, żeby jej nie powtarzać.
      if (block.text && !inner.some(Boolean)) useImage();
      return;
    }
    // Plik ma tylko skrawek tego, co widać w bloku (np. samą stopkę na skanie): bierzemy obraz.
    const fileWords = new Set(words([own[index], ...inner].join(' ')));
    const blockWords = words(block.text);
    const share = blockWords.filter((word) => fileWords.has(word)).length / blockWords.length;
    if (blockWords.length >= MIN_HIDDEN_WORDS && share < MIN_NATIVE_SHARE) return useImage();

    const diff = digitDiff(own[index], block.text) ?? currencySwap(own[index], block.text);
    if (diff) diffs.push(diff);
    // Te same liczby, ale w innej kolejności niż na obrazie: bierzemy układ, który widzi
    // człowiek. Cyfry obu odczytów są zgodne, więc odczyt z obrazu jest tu pewny.
    // Tabel to nie dotyczy: tam plik i OCR mogą iść innym porządkiem komórek.
    if (!diff && block.type !== 'table' && digitTrail(own[index]) !== digitTrail(block.text)) {
      diffs.push('liczby w tekście PDF stoją w innej kolejności niż na obrazie (użyto obrazu)');
      return useImage();
    }
    fromNative += 1;
    output.push(label(block.type, own[index]));
  });
  if (visibleLoose) output.push(visibleLoose);

  const source: PageSource = fromImage === 0 ? 'text' : fromNative === 0 ? 'image' : 'mixed';
  return {
    page: native.page,
    text: output.join('\n'),
    source,
    check: 'compared',
    hiddenLines,
    numberDiff: diffs.length > 0 ? [...new Set(diffs)].join('; ') : null,
  };
}

/**
 * Tłumaczy odpowiedź serwera o jednej stronie na odczyt OCR. Pusta lista bloków znaczy
 * wyłącznie "usługa poprawnie odpowiedziała, że nic nie widzi"; awaria i ucięta odpowiedź
 * mają własne wartości. Starszy serwer nie przysyła pola "status", tylko "ok".
 */
export function toOcrRead(page: OcrPageResult): OcrRead {
  const status = page.status ?? (page.ok ? (page.blocks.length > 0 ? 'read' : 'empty') : 'failed');
  if (status === 'read') return page.blocks.length > 0 ? page.blocks : 'failed';
  return status === 'empty' ? [] : status;
}

/** Strona z mniejszą ilością tekstu w pliku to zapewne skan (czasem z samą tekstową stopką). */
const SPARSE_PAGE_CHARS = 300;

/**
 * Wybiera strony do OCR. Gdy dokument mieści się w limicie, bierzemy wszystkie.
 * Gdy jest dłuższy: najpierw strony z małą ilością tekstu (skany, także te z tekstową
 * stopką), bo ich treści nie da się odczytać inaczej; potem kolejne od początku.
 */
export function chooseOcrPages(pages: NativePage[], limit: number): number[] {
  if (pages.length <= limit) return pages.map((page) => page.page);
  const chars = (page: NativePage) => page.pieces.reduce((sum, piece) => sum + piece.str.length, 0);
  const sparse = pages.filter((page) => chars(page) < SPARSE_PAGE_CHARS);
  const rest = pages.filter((page) => chars(page) >= SPARSE_PAGE_CHARS);
  return [...sparse, ...rest]
    .slice(0, limit)
    .map((page) => page.page)
    .sort((a, b) => a - b);
}
