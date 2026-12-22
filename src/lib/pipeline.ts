import {
  hasEnoughContent,
  MAX_PAGES,
  MIN_WORDS,
  OCR_PAGES_PER_ANALYSIS,
} from '../../shared/limits';
import type { Analysis } from '../../shared/schema';
import { postAnalyze, postOcr } from '../api/client';
import { buildAnalysis } from './analysis';
import type { PageLayout } from './locate';
import { CHECKED, chooseOcrPages, mergePage, toOcrRead } from './merge';
import { openPdf, readNativePage, renderPage } from './pdf';
import { AppError, type NativePage, type OcrRead } from './types';

/** Etapy pokazywane użytkownikowi w trakcie pracy. Każdy odpowiada prawdziwej czynności. */
export type Step = 'read' | 'ocr' | 'ai' | 'verify';

/**
 * Cały przebieg analizy jednego pliku, od otwarcia PDF do gotowego wyniku.
 *
 * 1. Odczyt tekstu z PDF (w przeglądarce, plik nie jest nigdzie wysyłany w całości).
 * 2. Narysowanie stron: obraz idzie do OCR, a na pikselach sprawdzamy, czy tekst pliku widać.
 * 3. Połączenie obu odczytów (merge) i odsianie tekstu niewidocznego.
 * 4. Analiza AI na serwerze.
 * 5. Kontrola wyniku z treścią dokumentu i walidacja schematem.
 *
 * "signal" pozwala przerwać pracę, gdy użytkownik wybierze inny plik.
 * "started" to chwila wybrania pliku: od niej liczymy czas analizy zapisany w wyniku.
 *
 * Oprócz wyniku zwraca układ stron (położenie tekstu i bloków OCR). Służy tylko podglądowi
 * dokumentu obok wyniku i żyje w pamięci do zamknięcia wyniku.
 */
export async function runAnalysis(
  file: File,
  onStep: (step: Step, detail?: string) => void,
  signal: AbortSignal,
  started = performance.now(),
): Promise<{ analysis: Analysis; layouts: PageLayout[] }> {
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
    for (const pageNumber of chooseOcrPages(natives, OCR_PAGES_PER_ANALYSIS)) {
      onStep('read', `strona ${pageNumber} z ${total}`);
      const rendered = await renderPage(pdf, natives[pageNumber - 1]);
      natives[pageNumber - 1] = rendered.native;
      images.push({ page: pageNumber, image: rendered.image });
      signal.throwIfAborted();
    }

    // Wynik OCR każdej strony: bloki, 'incomplete' (odpowiedź ucięta), 'failed' (wysłana, ale
    // bez odpowiedzi) albo 'skipped' (niewysłana). Kłopot z OCR nie przerywa analizy: zostaje
    // tekst z pliku i ostrzeżenie z numerem strony.
    onStep('ocr');
    const reads = new Map<number, OcrRead>(images.map(({ page }) => [page, 'failed']));
    for (const page of await postOcr(images, signal)) reads.set(page.page, toOcrRead(page));

    // 3. Połączenie odczytów.
    const merged = natives.map((native) => mergePage(native, reads.get(native.page) ?? 'skipped'));
    const text = merged.map((page) => page.text).join('\n');
    if (!hasEnoughContent(text)) {
      // Trzy różne przyczyny, trzy różne komunikaty. Ponowienie ma sens tylko przy awarii OCR.
      if (merged.some((page) => !CHECKED.includes(page.check) && page.check !== 'skipped')) {
        throw new AppError(
          'Nie udało się odczytać obrazu stron, a sam plik zawiera za mało tekstu (to zapewne skan). ' +
            'Usługa rozpoznawania tekstu nie odpowiedziała albo zwróciła niepełny wynik. Spróbuj ponownie za chwilę.',
          true,
        );
      }
      if (!text.trim()) {
        throw new AppError(
          'W tym pliku nie ma tekstu do analizy: strony są puste albo nie ma na nich czytelnych słów.',
        );
      }
      throw new AppError(
        `W dokumencie jest za mało tekstu, żeby przygotować rzetelne podsumowanie (potrzeba co najmniej ${MIN_WORDS} słów).`,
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
    const analysis = buildAnalysis({
      fileName: file.name,
      totalPages: total,
      pages: merged,
      model,
      response: result,
      durationMs: performance.now() - started,
    });
    // Czas liczymy do gotowego, sprawdzonego wyniku: razem z kontrolą cytatów i schematem.
    analysis.meta.durationMs = Math.round(performance.now() - started);
    const layouts = natives.map((native) => {
      const read = reads.get(native.page);
      return {
        page: native.page,
        pieces: native.pieces.filter((piece) => !piece.invisible),
        blocks: Array.isArray(read) ? read : null,
      };
    });
    return { analysis, layouts };
  } finally {
    // Zwalnia pamięć i zatrzymuje wątek pdf.js niezależnie od tego, czy analiza się udała.
    void pdf.loadingTask.destroy();
  }
}
