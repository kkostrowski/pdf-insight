import { MAX_OCR_PAGES, MAX_PAGES, MIN_TEXT_CHARS } from '../../shared/limits';
import type { Analysis, OcrBlock } from '../../shared/schema';
import { ApiError, postAnalyze, postOcr } from '../api/client';
import { buildAnalysis } from './analysis';
import { chooseOcrPages, mergePage } from './merge';
import { openPdf, readNativePage, renderPageJpeg } from './pdf';
import { AppError, type NativePage } from './types';

/** Etapy pokazywane użytkownikowi w trakcie pracy. Każdy odpowiada prawdziwej czynności. */
export type Step = 'read' | 'ocr' | 'ai' | 'verify';

/**
 * Cały przebieg analizy jednego pliku, od otwarcia PDF do gotowego wyniku.
 *
 * 1. Odczyt tekstu z PDF (w przeglądarce, plik nie jest nigdzie wysyłany w całości).
 * 2. Narysowanie stron i wysłanie obrazów do OCR.
 * 3. Połączenie obu odczytów (merge) i odsianie tekstu niewidocznego.
 * 4. Analiza AI na serwerze.
 * 5. Kontrola wyniku z treścią dokumentu i walidacja schematem.
 *
 * "signal" pozwala przerwać pracę, gdy użytkownik wybierze inny plik.
 */
export async function runAnalysis(
  file: File,
  onStep: (step: Step, detail?: string) => void,
  signal: AbortSignal,
): Promise<Analysis> {
  const started = performance.now();
  onStep('read');
  const pdf = await openPdf(file);
  try {
    const total = pdf.numPages;
    if (total > MAX_PAGES) {
      throw new AppError(
        `Dokument ma ${total} stron. Największa obsługiwana liczba to ${MAX_PAGES}.`,
      );
    }

    // 1. Tekst wszystkich stron.
    const natives: NativePage[] = [];
    for (let pageNumber = 1; pageNumber <= total; pageNumber++) {
      natives.push(await readNativePage(pdf, pageNumber));
      signal.throwIfAborted();
    }

    // 2. Obrazy stron do OCR (po kolei, żeby nie trzymać w pamięci wielu dużych obrazów naraz).
    const images: Array<{ page: number; image: string }> = [];
    for (const pageNumber of chooseOcrPages(natives, MAX_OCR_PAGES)) {
      onStep('read', `strona ${pageNumber} z ${total}`);
      images.push({ page: pageNumber, image: await renderPageJpeg(pdf, pageNumber) });
      signal.throwIfAborted();
    }

    onStep('ocr');
    const ocrBlocks = new Map<number, OcrBlock[]>();
    try {
      for (const page of await postOcr(images, signal)) {
        if (page.ok) ocrBlocks.set(page.page, page.blocks);
      }
    } catch (error) {
      // Bez OCR da się jeszcze przeanalizować sam tekst z PDF (wynik dostanie adnotację).
      // Przerwanie przez użytkownika i przekroczony limit żądań przekazujemy dalej.
      if (signal.aborted) throw error;
      if (error instanceof ApiError && error.code === 'RATE_LIMITED') throw error;
    }

    // 3. Połączenie odczytów.
    const merged = natives.map((native) => mergePage(native, ocrBlocks.get(native.page) ?? null));
    const chars = merged.reduce((sum, page) => sum + page.text.length, 0);
    if (chars < MIN_TEXT_CHARS) {
      throw new AppError(
        'W dokumencie jest za mało tekstu, żeby przygotować rzetelne podsumowanie. ' +
          'Jeśli to skan, mógł nie zostać rozpoznany.',
      );
    }

    // 4. Analiza AI.
    onStep('ai');
    const readable = merged
      .filter((page) => page.text)
      .map(({ page, text, source }) => ({ page, text, source }));
    const { model, result } = await postAnalyze(readable, signal);

    // 5. Kontrola i złożenie końcowego wyniku.
    onStep('verify');
    return buildAnalysis({
      fileName: file.name,
      totalPages: total,
      pages: merged,
      model,
      response: result,
      durationMs: performance.now() - started,
    });
  } finally {
    // Zwalnia pamięć i zatrzymuje wątek pdf.js niezależnie od tego, czy analiza się udała.
    void pdf.loadingTask.destroy();
  }
}
