import { useCallback, useRef, useState } from 'react';
import type { Analysis } from '../shared/schema';
import { ApiError } from './api/client';
import { ErrorPanel } from './components/ErrorPanel';
import { HistoryPanel } from './components/HistoryPanel';
import { Home } from './components/Home';
import { HistoryIcon, LogoIcon } from './components/icons';
import { Progress } from './components/Progress';
import { ResultView } from './components/ResultView';
import { clearHistory, loadHistory, saveToHistory } from './lib/history';
import type { PageLayout } from './lib/locate';
import { runAnalysis, type Step } from './lib/pipeline';
import { AppError } from './lib/types';
import { validatePdfFile } from './lib/validateFile';

/**
 * Stan ekranu. Aplikacja jest zawsze w dokładnie jednym z czterech stanów (F-06):
 * pusty, praca w toku, wynik albo błąd.
 * Wynik świeżej analizy ma przy sobie plik i układ stron (do podglądu dokumentu).
 * Wynik otwarty z historii ich nie ma, bo historia nie przechowuje pliku PDF.
 */
type View =
  | { kind: 'idle' }
  | { kind: 'working'; fileName: string; step: Step; detail?: string }
  | { kind: 'done'; analysis: Analysis; file: File | null; layouts: PageLayout[] }
  | { kind: 'error'; message: string; file: File | null };

/** Główny komponent: trzyma stan ekranu i uruchamia analizę. */
export default function App() {
  const [view, setView] = useState<View>({ kind: 'idle' });
  const [history, setHistory] = useState<Analysis[]>(() => loadHistory());
  const historyDialog = useRef<HTMLDialogElement>(null);
  // "Wyłącznik" bieżącej analizy. Nowa analiza przerywa poprzednią.
  const running = useRef<AbortController | null>(null);

  /**
   * Uruchamia analizę pliku. Każde uruchomienie ma własny wyłącznik: gdy użytkownik
   * wybierze plik B w trakcie analizy A, spóźniona odpowiedź A zostanie zignorowana
   * i nie nadpisze wyniku B.
   */
  const start = useCallback(async (file: File) => {
    // Czas analizy liczymy od chwili wybrania pliku, razem ze sprawdzeniem pliku.
    const started = performance.now();
    running.current?.abort();
    const current = new AbortController();
    running.current = current;
    historyDialog.current?.close();

    const problem = await validatePdfFile(file);
    if (current.signal.aborted) return;
    if (problem) {
      setView({ kind: 'error', message: problem, file: null });
      return;
    }

    setView({ kind: 'working', fileName: file.name, step: 'read' });
    try {
      const { analysis, layouts } = await runAnalysis(
        file,
        (step, detail) => {
          if (!current.signal.aborted) {
            setView({ kind: 'working', fileName: file.name, step, detail });
          }
        },
        current.signal,
        started,
      );
      if (current.signal.aborted) return;
      setHistory(saveToHistory(analysis));
      setView({ kind: 'done', analysis, file, layouts });
    } catch (error) {
      if (current.signal.aborted) return;
      const known = error instanceof AppError || error instanceof ApiError;
      setView({
        kind: 'error',
        message: known ? error.message : 'Wystąpił nieoczekiwany błąd. Spróbuj ponownie.',
        // Przycisk ponowienia tylko wtedy, gdy ponowna próba może coś zmienić.
        file: error instanceof AppError && !error.retryable ? null : file,
      });
    }
  }, []);

  /** Przerywa bieżącą pracę i wraca do ekranu startowego. */
  const reset = useCallback(() => {
    running.current?.abort();
    historyDialog.current?.close();
    setView({ kind: 'idle' });
  }, []);

  const fileName =
    view.kind === 'done'
      ? view.analysis.document.fileName
      : view.kind === 'working'
        ? view.fileName
        : null;

  return (
    <div className="app">
      <header className="topbar">
        <button type="button" className="brand" onClick={reset} aria-label="PDF Insight: start">
          <LogoIcon />
          <span>
            PDF <em>Insight</em>
          </span>
        </button>
        {fileName && <span className="crumb">{fileName}</span>}
        <span className="grow" />
        {(view.kind === 'idle' || view.kind === 'done') && (
          <button
            type="button"
            className="outline"
            aria-haspopup="dialog"
            onClick={() => {
              setHistory(loadHistory());
              historyDialog.current?.showModal();
            }}
          >
            <HistoryIcon /> Historia ({history.length})
          </button>
        )}
      </header>
      <dialog
        ref={historyDialog}
        className="archive"
        aria-labelledby="history-title"
        onKeyDown={(event) => event.stopPropagation()}
      >
        <button type="button" className="dismiss" onClick={() => historyDialog.current?.close()}>
          Zamknij historię ×
        </button>
        <HistoryPanel
          items={history}
          onOpen={(analysis) => {
            historyDialog.current?.close();
            if (view.kind === 'done' && view.analysis.meta.analyzedAt === analysis.meta.analyzedAt)
              return;
            running.current?.abort();
            setView({ kind: 'done', analysis, file: null, layouts: [] });
          }}
          onClear={() => {
            clearHistory();
            setHistory([]);
          }}
        />
        <p>
          W tej przeglądarce zapisujemy do 10 wyników, bez plików PDF. Otwarcie wcześniejszej
          analizy zastąpi bieżący widok.
        </p>
      </dialog>
      {view.kind === 'idle' && <Home onFile={(file) => void start(file)} history={null} />}
      {view.kind === 'working' && (
        <Progress fileName={view.fileName} step={view.step} detail={view.detail} onCancel={reset} />
      )}
      {view.kind === 'error' && (
        <ErrorPanel
          message={view.message}
          onRetry={view.file ? () => void start(view.file as File) : null}
          onReset={reset}
        />
      )}
      {view.kind === 'done' && (
        <ResultView
          // Nowy wynik to nowy widok: podgląd, przypięcia i przewinięcie zaczynają od zera.
          key={view.analysis.meta.analyzedAt}
          analysis={view.analysis}
          file={view.file}
          layouts={view.layouts}
          onRetry={view.file ? () => void start(view.file as File) : null}
        />
      )}
    </div>
  );
}
