import { indexReferences } from './references';
import { hasEnoughContent, MAX_PAGES, MIN_WORDS } from '../../shared/limits';
import { AnalysisSchema, type Analysis } from '../../shared/schema';
import { postAnalyze, postOcrPack } from '../api/client';
import { buildAnalysis } from './analysis';
import type { PageLayout } from './locate';
import { CHECKED, mergePage } from './merge';
import { createOcrPacks } from './ocrPacks';
import { openPdf, readNativePage, renderPage } from './pdf';
import { AppError, type NativePage } from './types';

/** Etapy pokazywane użytkownikowi w trakcie pracy. Każdy odpowiada prawdziwej czynności. */
export type Step = 'read' | 'ocr' | 'ai' | 'verify';

/**
 * Cały przebieg analizy jednego pliku, od otwarcia PDF do gotowego wyniku.
 *
 * 1. Odczyt tekstu z PDF (w przeglądarce, plik nie jest nigdzie wysyłany w całości).
 * 2. Narysowanie KAŻDEJ strony: obraz idzie do OCR, a na pikselach sprawdzamy, czy tekst
 *    pliku widać. Obrazy wychodzą paczkami w trakcie rysowania, więc serwer czyta pierwsze
 *    strony, zanim przeglądarka narysuje ostatnie.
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
    const readDone = performance.now();

    // 2. Obrazy stron do OCR. Strony rysujemy po kolei (jedno płótno naraz), a każda pełna
    // paczka wychodzi do serwera od razu. Wynik OCR każdej strony to bloki, 'incomplete'
    // (odpowiedź ucięta) albo 'failed' (brak poprawnej odpowiedzi). Kłopot z OCR nie przerywa
    // analizy: zostaje tekst z pliku i ostrzeżenie z numerem strony.
    const packs = createOcrPacks((pages) => postOcrPack(pages, signal), signal);
    let renderMs = 0;
    for (const native of natives) {
      onStep('read', `strona ${native.page} z ${total}`);
      const renderStarted = performance.now();
      const rendered = await renderPage(pdf, native);
      renderMs += performance.now() - renderStarted;
      natives[native.page - 1] = rendered.native;
      packs.add({ page: native.page, image: rendered.image });
      signal.throwIfAborted();
    }
    onStep('ocr');
    const { reads, timing: ocrTiming } = await packs.finish();

    // 3. Połączenie odczytów.
    const merged = natives.map((native) => mergePage(native, reads.get(native.page) ?? 'failed'));
    const text = merged.map((page) => page.text).join('\n');
    if (!hasEnoughContent(text)) {
      // Trzy różne przyczyny, trzy różne komunikaty. Ponowienie ma sens tylko przy awarii OCR.
      if (merged.some((page) => !CHECKED.includes(page.check))) {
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
    const analysisStarted = performance.now();
    const { model, result, questions } = await postAnalyze(readable, signal);
    const analysisDone = performance.now();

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
    // Obok zapisujemy czas każdego etapu (same liczby), żeby było widać, na co poszedł.
    Object.assign(analysis, indexReferences(analysis, readable));
    const finished = performance.now();
    analysis.meta.durationMs = Math.round(finished - started);
    analysis.meta.timings = {
      read: Math.round(readDone - started),
      render: Math.round(renderMs),
      ocr: Math.round(ocrTiming.total),
      analysis: Math.round(analysisDone - analysisStarted),
      verify: Math.round(finished - analysisDone),
      // Pomiar z serwera jest tylko wtedy, gdy serwer go przysłał (starsza wersja nie przysyła).
      ocrQueue: ocrTiming.measured ? Math.round(ocrTiming.queue) : undefined,
      ocrService: ocrTiming.measured ? Math.round(ocrTiming.service) : undefined,
      questions,
    };
    // Pomiar dopisaliśmy po kontroli wyniku, więc schemat sprawdza całość jeszcze raz:
    // na ekran i do pliku JSON trafia tylko to, co przeszło walidację.
    if (!AnalysisSchema.safeParse(analysis).success) {
      throw new AppError(
        'Wynik analizy nie przeszedł kontroli poprawności. Spróbuj ponownie.',
        true,
      );
    }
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
