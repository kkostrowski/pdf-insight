import type { OcrBlock } from '../../../shared/schema';
import { config } from '../config';
import { ProviderError, type OcrPageOutcome, type OcrProvider } from './types';

// Adapter OCR dla usługi DeepSeek.
// To jedyny plik, który zna adres tej usługi i format jej odpowiedzi. Na zewnątrz oddaje
// bloki we wspólnym formacie aplikacji (rodzaj, prostokąt 0–1000, czysty tekst).

const OCR_URL = 'https://api.deepseek.com/v1/tools/ocr';

// Format odpowiedzi DeepSeek: <｜ref｜>rodzaj<｜/ref｜><｜box｜>[[x1,y1,x2,y2]]<｜/box｜> tekst bloku
const BLOCK_PATTERN =
  /<｜ref｜>(.*?)<｜\/ref｜><｜box｜>\[\[(\d+),\s*(\d+),\s*(\d+),\s*(\d+)\]\]<｜\/box｜>([\s\S]*?)(?=<｜ref｜>|$)/g;

/** Tłumaczenie nazw bloków DeepSeek na rodzaje używane w aplikacji. */
const TYPE_MAP: Record<string, OcrBlock['type']> = {
  title: 'title',
  text: 'text',
  list: 'list',
  table: 'table',
  table_caption: 'caption',
  image_caption: 'caption',
  header: 'header',
  footer: 'footer',
  page_footnote: 'footnote',
  table_footnote: 'footnote',
  image: 'image',
};

/**
 * Czyści tekst bloku: tabele przychodzą jako HTML, więc wiersz tabeli zamieniamy na jedną
 * linię, a komórki rozdzielamy znakiem "|". Pozostałe znaczniki usuwamy.
 * Odnośniki przypisów przychodzą w notacji matematycznej, np. \( ^{1} \): zostawiamy samo "1".
 */
export function cleanOcrText(text: string): string {
  return text
    .replace(/\\\(\s*[\^_]\{([^}]*)\}\s*\\\)/g, '$1')
    .replace(/<\/tr>/gi, '\n')
    .replace(/<\/t[dh]>/gi, ' | ')
    .replace(/<｜[^｜]*｜>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/ \| *\n/g, '\n')
    .replace(/ *\n */g, '\n')
    .trim();
}

/**
 * Rozbiera surową odpowiedź DeepSeek na bloki we wspólnym formacie.
 * Gdy usługa zwróci sam tekst bez znaczników bloków, oddajemy jeden blok na całą stronę.
 */
export function parseDeepseekBlocks(raw: string): OcrBlock[] {
  const blocks = [...raw.matchAll(BLOCK_PATTERN)].map((match): OcrBlock => ({
    type: TYPE_MAP[match[1].trim()] ?? 'other',
    box: [Number(match[2]), Number(match[3]), Number(match[4]), Number(match[5])],
    text: cleanOcrText(match[6]),
  }));
  if (blocks.length > 0) return blocks;
  const text = cleanOcrText(raw);
  return text ? [{ type: 'text', box: [0, 0, 1000, 1000], text }] : [];
}

/** Czy wartość jest obiektem (a nie np. liczbą, tekstem albo null). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * Zamienia odpowiedź DeepSeek na wynik każdej z "expected" wysłanych stron, w kolejności
 * wysłania. Działa dla jednego obrazu i dla pliku wielostronicowego.
 *
 * Usługa po rozpoczęciu rozpoznawania zawsze odpowiada kodem 200, także gdy coś poszło źle.
 * Dlatego każdą stronę oceniamy osobno:
 *  - obiekt "error" albo brak listy stron: żadna strona nie jest odczytana,
 *  - strony szukamy po polu "index" (numeracja od 0). Brak strony, numer spoza zakresu
 *    albo powtórzony numer to błąd tej strony, a nie "pusta strona",
 *  - "finish_reason" inne niż "stop" oznacza, że tekst jest ucięty,
 *  - dopiero poprawnie zakończona strona bez tekstu jest wynikiem "pustym".
 */
export function readDeepseekResponse(data: unknown, expected: number): OcrPageOutcome[] {
  const outcomes: OcrPageOutcome[] = Array.from({ length: expected }, () => ({ status: 'failed' }));
  if (!isRecord(data) || data.error || !Array.isArray(data.pages)) return outcomes;

  const pages = data.pages.filter(isRecord);
  // Starsze odpowiedzi dla pojedynczego obrazu nie miały pola "index": wtedy liczy się kolejność.
  const numbered = pages.some((page) => page.index !== undefined);
  const seen = new Map<number, number>();
  pages.forEach((page, position) => {
    const index = numbered ? page.index : position;
    if (typeof index === 'number') seen.set(index, (seen.get(index) ?? 0) + 1);
  });

  pages.forEach((page, position) => {
    const index = numbered ? page.index : position;
    if (typeof index !== 'number' || !Number.isInteger(index)) return;
    if (index < 0 || index >= expected || seen.get(index) !== 1) return;
    if (page.finish_reason === 'length') {
      outcomes[index] = { status: 'incomplete' };
    } else if (page.finish_reason === 'stop') {
      const blocks = parseDeepseekBlocks(typeof page.text === 'string' ? page.text : '');
      outcomes[index] = blocks.length > 0 ? { status: 'read', blocks } : { status: 'empty' };
    }
  });
  return outcomes;
}

export const deepseekOcr: OcrProvider = {
  name: 'deepseek-ocr',
  ready: Boolean(config.deepseekApiKey),

  /** Jedno wywołanie usługi dla jednej strony. */
  async recognize(jpeg, signal) {
    const form = new FormData();
    form.append('purpose', 'rich_layout_recognition');
    form.append('file', new Blob([jpeg], { type: 'image/jpeg' }), 'page.jpg');

    const response = await fetch(OCR_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.deepseekApiKey}` },
      body: form,
      signal,
    });
    if (!response.ok) {
      // Kody 4xx (poza "za dużo żądań" i "za długo") oznaczają błąd, którego ponowienie nie naprawi.
      const permanent =
        response.status >= 400 && response.status < 500 && ![408, 429].includes(response.status);
      throw new ProviderError(`OCR HTTP ${response.status}`, permanent);
    }
    return readDeepseekResponse(await response.json(), 1)[0];
  },
};
