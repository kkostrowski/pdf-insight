import { useCallback, useRef, useState } from 'react';
import type { Analysis } from '../shared/schema';
import { ApiError } from './api/client';
import { ErrorPanel } from './components/ErrorPanel';
import { HistoryPanel } from './components/HistoryPanel';
import { Progress } from './components/Progress';
import { ResultView } from './components/ResultView';
import { UploadZone } from './components/UploadZone';
import { clearHistory, loadHistory, saveToHistory } from './lib/history';
import { runAnalysis, type Step } from './lib/pipeline';
import { AppError } from './lib/types';
import { validatePdfFile } from './lib/validateFile';

/**
 * Stan ekranu. Aplikacja jest zawsze w dokładnie jednym z czterech stanów (F-06):
 * pusty, praca w toku, wynik albo błąd.
 */
type View =
  | { kind: 'idle' }
  | { kind: 'working'; fileName: string; step: Step; detail?: string }
  | { kind: 'done'; analysis: Analysis; file: File | null }
  | { kind: 'error'; message: string; file: File | null };

/** Główny komponent: trzyma stan ekranu i uruchamia analizę. */
export default function App() {
  const [view, setView] = useState<View>({ kind: 'idle' });
  const [history, setHistory] = useState<Analysis[]>(() => loadHistory());
  const [historyOpen, setHistoryOpen] = useState(false);
  // "Wyłącznik" bieżącej analizy. Nowa analiza przerywa poprzednią.
  const running = useRef<AbortController | null>(null);

  /**
   * Uruchamia analizę pliku. Każde uruchomienie ma własny wyłącznik: gdy użytkownik
   * wybierze plik B w trakcie analizy A, spóźniona odpowiedź A zostanie zignorowana
   * i nie nadpisze wyniku B.
   */
  const start = useCallback(async (file: File) => {
    running.current?.abort();
    const current = new AbortController();
    running.current = current;
    setHistoryOpen(false);

    const problem = await validatePdfFile(file);
    if (current.signal.aborted) return;
    if (problem) {
      setView({ kind: 'error', message: problem, file: null });
      return;
    }

    setView({ kind: 'working', fileName: file.name, step: 'read' });
    try {
      const analysis = await runAnalysis(
        file,
        (step, detail) => {
          if (!current.signal.aborted) {
            setView({ kind: 'working', fileName: file.name, step, detail });
          }
        },
        current.signal,
      );
      if (current.signal.aborted) return;
      setHistory(saveToHistory(analysis));
      setView({ kind: 'done', analysis, file });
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
    setView({ kind: 'idle' });
  }, []);

  return (
    <div className="page">
      <header className="topbar">
        <button type="button" className="brand" onClick={reset}>
          PDF Insight
        </button>
        <button
          type="button"
          className="button ghost"
          aria-expanded={historyOpen}
          onClick={() => setHistoryOpen((open) => !open)}
        >
          Historia ({history.length})
        </button>
      </header>

      <main className="content">
        {historyOpen && (
          <HistoryPanel
            items={history}
            onOpen={(analysis) => {
              running.current?.abort();
              setHistoryOpen(false);
              setView({ kind: 'done', analysis, file: null });
            }}
            onClear={() => {
              clearHistory();
              setHistory([]);
            }}
          />
        )}

        {view.kind === 'idle' && (
          <>
            <div className="intro">
              <h1>Zrozum dokument bez czytania całości</h1>
              <p>
                Wgraj PDF, a dostaniesz krótkie podsumowanie oraz uporządkowane dane: strony umowy,
                kwoty, daty i słowa kluczowe. Wynik pobierzesz jako plik JSON.
              </p>
            </div>
            <UploadZone onFile={start} />
          </>
        )}
        {view.kind === 'working' && (
          <Progress
            fileName={view.fileName}
            step={view.step}
            detail={view.detail}
            onCancel={reset}
          />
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
            analysis={view.analysis}
            onReset={reset}
            onRetry={view.file ? () => void start(view.file as File) : null}
          />
        )}
      </main>

      <footer className="footer">
        Zadanie rekrutacyjne. Treść dokumentu jest przetwarzana przez zewnętrzną usługę AI.
      </footer>
    </div>
  );
}
