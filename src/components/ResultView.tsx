import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  Component,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import type { Analysis } from '../../shared/schema';
import { locateText, type PageLayout } from '../lib/locate';
import { openPdf } from '../lib/pdf';
import { entriesOf } from '../lib/issues';
import {
  buildSpots,
  marksOnPage,
  relatedSpots,
  type ReaderView,
  type Target,
} from '../lib/targets';
import { PageView } from './PageView';
import { Reader } from './Reader';
import { ResultPanel } from './ResultPanel';

interface Props {
  analysis: Analysis;
  /** Plik PDF do podglądu albo null, gdy wynik otwarto z historii (plik nie jest tam zapisany). */
  file: File | null;
  /** Położenie tekstu na stronach, potrzebne do podświetleń. Puste dla wyniku z historii. */
  layouts: PageLayout[];
  /** Ponowna analiza tego samego pliku albo null, gdy pliku już nie ma. */
  onRetry: (() => void) | null;
}

/** Szerokość lewego panelu w procentach: wartość początkowa, granice i krok strzałek. */
const SPLIT = { start: 46, min: 30, max: 68, step: 2 };

/** Ile milisekund kursor musi postać na pozycji, zanim podgląd pokaże jej źródło. */
const HOVER_DELAY = 95;

/** Ile kroków pamięta przycisk "Cofnij". */
const TRAIL_LIMIT = 30;

/** Widok początkowy: pierwsza strona bez wskazanego miejsca. */
const FIRST_PAGE: ReaderView = {
  mode: 'page',
  page: 1,
  activeKey: null,
  issueId: null,
  extra: null,
  note: null,
  origin: null,
  aim: 0,
};

/**
 * Otwiera plik PDF do podglądu i zamyka go, gdy wynik znika z ekranu (zwalnia pamięć).
 * Otwieranie trwa w tle: wynik analizy jest widoczny od razu i nie czeka na podgląd.
 */
function usePdf(file: File | null) {
  const [state, setState] = useState<{ pdf: PDFDocumentProxy | null; failed: boolean }>({
    pdf: null,
    failed: false,
  });
  useEffect(() => {
    if (!file) return;
    let closed = false;
    let opened: PDFDocumentProxy | null = null;
    openPdf(file).then(
      (pdf) => {
        if (closed) {
          void pdf.loadingTask.destroy();
        } else {
          opened = pdf;
          setState({ pdf, failed: false });
        }
      },
      () => {
        if (!closed) setState({ pdf: null, failed: true });
      },
    );
    return () => {
      closed = true;
      void opened?.loadingTask.destroy();
    };
  }, [file]);
  return state;
}

/**
 * Bezpiecznik podglądu: gdy rysowanie dokumentu się wysypie, zamiast pustego ekranu zostaje
 * komunikat, a wyniki po lewej działają dalej. React wymaga do tego komponentu-klasy.
 */
class PreviewGuard extends Component<{ children: ReactNode }, { broken: boolean }> {
  override state = { broken: false };

  /** Wywoływane przez React, gdy komponent w środku zgłosi błąd. */
  static getDerivedStateFromError() {
    return { broken: true };
  }

  /** Pokazuje podgląd albo komunikat zastępczy. */
  override render() {
    if (this.state.broken) {
      return (
        <p className="loading-doc" role="alert">
          Podgląd dokumentu przestał działać. Wyniki po lewej są kompletne i można je pobrać.
        </p>
      );
    }
    return this.props.children;
  }
}

/**
 * Ekran wyniku: po lewej dane (ResultPanel), po prawej dokument (Reader).
 * Ten komponent trzyma to, co łączy obie części: które miejsce jest wskazane, czy podgląd
 * jest zatrzymany, historię do cofania, szerokość paneli i drugi podgląd "Obok".
 * Wskazywanie niczego nie wysyła do serwera ani do modelu AI: korzysta z danych
 * policzonych podczas analizy.
 * Wynik z historii nie ma pliku, więc pokazuje same dane, w jednej kolumnie.
 */
export function ResultView({ analysis, file, layouts, onRetry }: Props) {
  const { pdf, failed } = usePdf(file);
  const spots = useMemo(() => buildSpots(analysis), [analysis]);
  const marks = useMemo(
    () => layouts.flatMap((layout) => marksOnPage(spots, layouts, layout.page)),
    [spots, layouts],
  );

  const [view, setView] = useState<ReaderView>(FIRST_PAGE);
  const [pinned, setPinned] = useState(false);
  const [trail, setTrail] = useState<ReaderView[]>([]);
  // Klucz miejsca otwartego w drugim podglądzie ("Obok") albo null.
  const [beside, setBeside] = useState<string | null>(null);
  const [split, setSplit] = useState(SPLIT.start);
  // Na telefonie widać jedną część naraz: wyniki albo dokument.
  const [showDocument, setShowDocument] = useState(false);
  const workspace = useRef<HTMLElement>(null);
  const hover = useRef(0);
  const aim = useRef(0);

  /**
   * Zamienia wskazaną pozycję na widok dokumentu. "stamp" to kolejny numer wskazania:
   * jego zmiana każe podglądowi przewinąć się do wskazanego miejsca.
   */
  const toView = useCallback(
    (target: Target, current: ReaderView, stamp: number): ReaderView => {
      const base = { ...FIRST_PAGE, aim: stamp };
      if (target.kind === 'spot' || target.kind === 'group') {
        const spot = spots.find((entry) => entry.key === target.key);
        if (!spot) return current;
        if (target.kind === 'group') {
          const group = [spot, ...relatedSpots(analysis, spots, spot.key)];
          if (group.some((s) => s.page !== spot.page)) {
            return {
              ...base,
              mode: 'issue',
              page: spot.page,
              origin: spot.owner,
              comparison: { title: spot.label, keys: group.map((s) => s.key) },
            };
          }
        }
        return { ...base, page: spot.page, activeKey: spot.key, origin: spot.owner };
      }
      if (target.kind === 'issue') {
        const item = entriesOf(analysis).find((entry) => entry.id === target.id);
        if (!item) return current;
        return {
          ...base,
          mode: 'issue',
          page: Math.min(...item.sources.map((source) => source.page)),
          issueId: item.id,
          origin: item.id,
        };
      }
      if (target.kind === 'page') {
        return { ...base, page: target.page, note: target.note, origin: target.origin };
      }
      // Nazwa osoby, firmy albo słowo: szukamy pierwszego wystąpienia w tekście stron.
      const found = locateText(layouts, target.text);
      if (!found) {
        return {
          ...base,
          page: current.page,
          origin: target.origin,
          note: `Nie znaleziono „${target.text}” w odczytanym tekście stron. W dokumencie ta nazwa może być zapisana w innej formie.`,
        };
      }
      return {
        ...base,
        page: found.page,
        activeKey: 'search',
        origin: target.origin,
        extra: {
          key: 'search',
          owner: target.origin,
          page: found.page,
          quote: target.text,
          tone: 'fact',
          label: `Pierwsze wystąpienie w tekście dokumentu (strona ${found.page}):`,
          boxes: found.boxes,
          precision: found.precision,
        },
      };
    },
    [analysis, layouts, spots],
  );

  /** Kursor odjechał: odwołuje podgląd, który jeszcze nie zdążył się pokazać. */
  const leave = useCallback(() => window.clearTimeout(hover.current), []);

  /** Najechanie albo fokus: po krótkiej chwili pokazuje źródło, o ile podgląd nie jest zatrzymany. */
  const preview = useCallback(
    (target: Target) => {
      window.clearTimeout(hover.current);
      if (pinned) return;
      hover.current = window.setTimeout(() => {
        const stamp = (aim.current += 1);
        setView((current) => toView(target, current, stamp));
      }, HOVER_DELAY);
    },
    [pinned, toView],
  );

  /** Przechodzi do nowego widoku i zapamiętuje poprzedni dla przycisku "Cofnij". */
  const go = useCallback(
    (next: (current: ReaderView) => ReaderView, pin: boolean) => {
      window.clearTimeout(hover.current);
      setTrail((steps) => [...steps.slice(-TRAIL_LIMIT + 1), view]);
      setView(next);
      setPinned(pin);
    },
    [view],
  );

  /** Kliknięcie pozycji: pokazuje źródło, zatrzymuje podgląd, a na telefonie otwiera dokument. */
  const pin = useCallback(
    (target: Target) => {
      const stamp = (aim.current += 1);
      go((current) => toView(target, current, stamp), true);
      setShowDocument(true);
    },
    [go, toView],
  );

  /** Wskazanie podświetlenia w samym dokumencie. Strona zostaje na miejscu, nie przewijamy jej. */
  const pick = useCallback(
    (key: string, pinIt: boolean) => {
      window.clearTimeout(hover.current);
      const spot = spots.find((entry) => entry.key === key);
      if (!spot || (pinned && !pinIt)) return;
      const next = (current: ReaderView): ReaderView => ({
        ...current,
        mode: 'page',
        comparison: undefined,
        aim: -1,
        page: spot.page,
        issueId: null,
        activeKey: key,
        origin: spot.owner,
        extra: null,
        note: null,
      });
      if (!pinIt) {
        setView(next);
        return;
      }
      go(next, true);
      // Pokazuje po lewej wiersz, do którego należy kliknięte miejsce.
      document.getElementById(`row-${spot.owner}`)?.scrollIntoView({ block: 'nearest' });
    },
    [go, pinned, spots],
  );

  // Czas na przejście kursorem do odnośnika na marginesie.
  const leaveMark = useCallback(() => {
    window.clearTimeout(hover.current);
    if (pinned) return;
    hover.current = window.setTimeout(
      () =>
        setView((current) =>
          current.mode === 'page'
            ? { ...current, activeKey: null, extra: null, origin: null }
            : current,
        ),
      550,
    );
  }, [pinned]);

  /** Pokazuje wybraną stronę bez wskazanego miejsca (strzałki i lista stron w podglądzie). */
  const showPage = useCallback(
    (page: number) => {
      const stamp = (aim.current += 1);
      go(() => ({ ...FIRST_PAGE, page, aim: stamp }), false);
    },
    [go],
  );

  /** Cofa do poprzedniego widoku dokumentu. */
  const undo = useCallback(() => {
    const previous = trail[trail.length - 1];
    if (!previous) return;
    setTrail(trail.slice(0, -1));
    setView({ ...previous, aim: ++aim.current });
    setPinned(false);
  }, [trail]);

  // Esc zwalnia kolejno: drugi podgląd, zatrzymanie, widok wycinków rozbieżności.
  useEffect(() => {
    /** Obsługa klawisza Esc w całym ekranie wyniku. */
    function onKey(event: globalThis.KeyboardEvent) {
      if (event.key !== 'Escape') return;
      if (beside) setBeside(null);
      else if (pinned) {
        setPinned(false);
        setView((current) => ({ ...current, activeKey: null, extra: null, origin: null }));
      } else if (view.mode === 'issue')
        setView({ ...view, mode: 'page', issueId: null, comparison: undefined });
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [beside, pinned, view]);

  // Po zamknięciu wyniku nie zostawiamy odliczania podglądu w tle.
  useEffect(() => () => window.clearTimeout(hover.current), []);

  /** Przeciąganie suwaka między panelami: szerokość lewego panelu idzie za kursorem. */
  function dragSplit(event: PointerEvent<HTMLDivElement>) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId) || !workspace.current) return;
    const box = workspace.current.getBoundingClientRect();
    const percent = ((event.clientX - box.left) / box.width) * 100;
    setSplit(Math.round(Math.max(SPLIT.min, Math.min(SPLIT.max, percent))));
  }

  /** Suwak z klawiatury: strzałki zmieniają szerokość, Home wraca do ustawienia początkowego. */
  function keySplit(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'ArrowLeft') setSplit(Math.max(SPLIT.min, split - SPLIT.step));
    else if (event.key === 'ArrowRight') setSplit(Math.min(SPLIT.max, split + SPLIT.step));
    else if (event.key === 'Home') setSplit(SPLIT.start);
    else return;
    event.preventDefault();
  }

  const besideSpot = spots.find((spot) => spot.key === beside);
  const className = ['workspace', file ? '' : 'solo', showDocument ? 'show-doc' : '']
    .filter(Boolean)
    .join(' ');

  return (
    <main className={className} ref={workspace} style={{ '--split': `${split}%` } as CSSProperties}>
      <div className="left">
        <ResultPanel
          analysis={analysis}
          link={{
            linked: file !== null && !failed,
            current: view.origin,
            onPreview: preview,
            onLeave: leaveMark,
            onPin: pin,
          }}
          onRetry={onRetry}
          onShowDocument={() => setShowDocument(true)}
        />
        {pdf && besideSpot && (
          <section className={`second tone-${besideSpot.tone}`} aria-label="Porównanie źródeł">
            <div className="backbar">
              <b>Porównanie źródeł · strona {besideSpot.page}</b>
              <button type="button" className="close" onClick={() => setBeside(null)}>
                <span aria-hidden="true">×</span> Zamknij porównanie i wróć do wyników
              </button>
            </div>
            <PageView
              pdf={pdf}
              page={besideSpot.page}
              zoom={100}
              marks={marks.filter((mark) => mark.page === besideSpot.page)}
              activeKey={besideSpot.key}
              relatedKeys={[]}
              aim={0}
              interactive={false}
              jumps={[]}
              onPick={pick}
              onLeave={leave}
              onGo={() => undefined}
              onBeside={() => undefined}
            />
            <p className="desc">
              <b>{besideSpot.label}</b> „{besideSpot.quote}”
            </p>
          </section>
        )}
      </div>

      {file && (
        <>
          <div
            className="split"
            role="separator"
            aria-orientation="vertical"
            aria-label="Szerokość panelu wyników"
            aria-valuemin={SPLIT.min}
            aria-valuemax={SPLIT.max}
            aria-valuenow={split}
            tabIndex={0}
            onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
            onPointerMove={dragSplit}
            onDoubleClick={() => setSplit(SPLIT.start)}
            onKeyDown={keySplit}
          />
          <section className="reader" aria-label="Dokument">
            {pdf ? (
              <PreviewGuard>
                <Reader
                  pdf={pdf}
                  analysis={analysis}
                  spots={spots}
                  layouts={layouts}
                  marks={marks}
                  view={view}
                  pinned={pinned}
                  canUndo={trail.length > 0}
                  onUndo={undo}
                  onPage={showPage}
                  onPick={pick}
                  onLeave={leaveMark}
                  onHold={leave}
                  onGo={(key) => pin({ kind: 'spot', key })}
                  onBeside={setBeside}
                  onUnpin={() => {
                    setPinned(false);
                    setView((current) => ({
                      ...current,
                      activeKey: null,
                      extra: null,
                      origin: null,
                    }));
                  }}
                  onShowResults={() => setShowDocument(false)}
                />
              </PreviewGuard>
            ) : (
              <p className="loading-doc" role="status">
                {failed
                  ? 'Nie udało się otworzyć podglądu dokumentu. Wyniki po lewej są kompletne.'
                  : 'Otwieram podgląd dokumentu…'}
              </p>
            )}
          </section>
        </>
      )}
    </main>
  );
}
