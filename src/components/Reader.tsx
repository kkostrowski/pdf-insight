import type { PDFDocumentProxy } from 'pdfjs-dist';
import { useState } from 'react';
import type { Analysis } from '../../shared/schema';
import { entriesOf, issueTitle } from '../lib/issues';
import { relatedSpots, toneOf, type Mark, type ReaderView, type Spot } from '../lib/targets';
import { PageView, type Jump } from './PageView';

interface Props {
  pdf: PDFDocumentProxy;
  analysis: Analysis;
  /** Wszystkie wskazywalne miejsca wyniku i te z nich, które udało się odnaleźć na stronach. */
  spots: Spot[];
  marks: Mark[];
  view: ReaderView;
  /** Czy podgląd jest zatrzymany kliknięciem (najechanie kursorem go wtedy nie zmienia). */
  pinned: boolean;
  canUndo: boolean;
  onUndo: () => void;
  onPage: (page: number) => void;
  /** Wskazanie podświetlenia w dokumencie: najechanie (pin = false) albo kliknięcie. */
  onPick: (key: string, pin: boolean) => void;
  onLeave: () => void;
  /** Przejście do miejsca na innej stronie. */
  onGo: (key: string) => void;
  /** Otwarcie innej strony obok, w miejscu wyników. */
  onBeside: (key: string) => void;
  onUnpin: () => void;
  /** Na telefonie: powrót z dokumentu do wyników. */
  onShowResults: () => void;
}

/** Granice i krok powiększenia strony, w procentach szerokości okna podglądu. */
const ZOOM = { min: 60, max: 260, step: 20 };

/**
 * Prawa część ekranu wyniku: dokument PDF z podświetlonymi źródłami.
 * Ma dwa układy. Zwykle pokazuje jedną stronę. Dla rozbieżności dzieli się w pionie na osobno
 * przewijane wycinki, po jednym na każdą stronę, na której leży jej źródło.
 * Na dole stoi opis tego, co jest wskazane, razem z cytatem.
 */
export function Reader({
  pdf,
  analysis,
  spots,
  marks,
  view,
  pinned,
  canUndo,
  onUndo,
  onPage,
  onPick,
  onLeave,
  onGo,
  onBeside,
  onUnpin,
  onShowResults,
}: Props) {
  const [zoom, setZoom] = useState(100);
  const [highlights, setHighlights] = useState(true);
  const total = pdf.numPages;

  const issue =
    view.mode === 'issue' ? entriesOf(analysis).find((item) => item.id === view.issueId) : null;
  const activeSpot = spots.find((spot) => spot.key === view.activeKey);
  const activeMark =
    view.extra ??
    marks.find((mark) => mark.key === view.activeKey && mark.page === view.page) ??
    null;

  // Powiązania aktywnego miejsca: te z tej samej strony łączy linia, do pozostałych
  // prowadzą odnośniki na marginesie, po jednym na stronę.
  const related = view.activeKey ? relatedSpots(analysis, spots, view.activeKey) : [];
  const jumps: Jump[] = [];
  for (const spot of related) {
    if (spot.page !== view.page && !jumps.some((jump) => jump.page === spot.page)) {
      jumps.push({ key: spot.key, page: spot.page, tone: spot.tone });
    }
  }
  jumps.sort((a, b) => a.page - b.page);

  /** Podświetlenia jednej strony. Po wyłączeniu przełącznika zostaje tylko wskazane miejsce. */
  const marksOn = (page: number) => {
    const here = marks.filter((mark) => mark.page === page);
    const all = view.extra && view.extra.page === page ? [...here, view.extra] : here;
    return highlights ? all : all.filter((mark) => mark.key === view.activeKey);
  };

  /** Opis pod dokumentem: co jest wskazane, cytat i uczciwa informacja o dokładności. */
  function description() {
    if (issue) {
      return (
        <>
          <b>{issueTitle(issue)}.</b> {issue.description}
        </>
      );
    }
    if (activeMark) {
      return (
        <>
          <b>{activeMark.label}</b> „{activeMark.quote}”
          {activeMark.precision === 'block' &&
            ' Ta strona jest skanem: zaznaczony jest cały blok, w którym odczytano ten fragment.'}
        </>
      );
    }
    if (activeSpot) {
      return (
        <>
          <b>{activeSpot.label}</b> „{activeSpot.quote}” Nie udało się wskazać dokładnego miejsca na
          stronie {activeSpot.page}, dlatego widać całą stronę bez zaznaczenia.
        </>
      );
    }
    if (view.note) return view.note;
    return 'Najedź na wiersz po lewej albo na podświetlenie w dokumencie, aby zobaczyć źródło. Kliknij, aby zatrzymać podgląd.';
  }

  return (
    <>
      <div className="tools" role="toolbar" aria-label="Podgląd dokumentu">
        <button type="button" className="to-results" onClick={onShowResults}>
          ← Wyniki
        </button>
        <button
          type="button"
          disabled={!canUndo}
          onClick={onUndo}
          aria-label="Cofnij"
          title="Cofnij"
        >
          ↶
        </button>
        <button
          type="button"
          disabled={view.page <= 1}
          onClick={() => onPage(view.page - 1)}
          aria-label="Poprzednia strona"
        >
          ‹
        </button>
        <select
          value={view.page}
          aria-label="Strona dokumentu"
          onChange={(event) => onPage(Number(event.target.value))}
        >
          {Array.from({ length: total }, (_, index) => (
            <option key={index + 1} value={index + 1}>
              Strona {index + 1} z {total}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={view.page >= total}
          onClick={() => onPage(view.page + 1)}
          aria-label="Następna strona"
        >
          ›
        </button>
        <span className="grow" />
        <button
          type="button"
          disabled={zoom <= ZOOM.min}
          onClick={() => setZoom(zoom - ZOOM.step)}
          aria-label="Pomniejsz"
        >
          −
        </button>
        <span className="zoom" aria-live="polite">
          {zoom}%
        </span>
        <button
          type="button"
          disabled={zoom >= ZOOM.max}
          onClick={() => setZoom(zoom + ZOOM.step)}
          aria-label="Powiększ"
        >
          +
        </button>
        <label>
          <input
            type="checkbox"
            checked={highlights}
            onChange={(event) => setHighlights(event.target.checked)}
          />{' '}
          Podświetlenia<span className="wide"> źródeł</span>
        </label>
      </div>

      {issue ? (
        <>
          <div className={`backbar tone-${toneOf(issue, analysis)}`}>
            <b>{issueTitle(issue)}</b>
            <button type="button" className="close" onClick={() => onPage(view.page)}>
              <span aria-hidden="true">×</span> Zamknij
            </button>
          </div>
          <div className={`views tone-${toneOf(issue, analysis)}`}>
            {[...new Set(issue.sources.map((source) => source.page))]
              .sort((a, b) => a - b)
              .map((page) => {
                const own = spots.filter((spot) => spot.owner === issue.id && spot.page === page);
                const found = marks.filter((mark) => mark.owner === issue.id && mark.page === page);
                return (
                  <div className="pane" key={page}>
                    <div className="bar">
                      <b>s. {page}</b>
                      <span>
                        {own.map((spot) => `„${spot.quote}”`).join(' · ')}
                        {found.length < own.length && ' (miejsca nie udało się zaznaczyć)'}
                      </span>
                      <span className="grow" />
                      <button type="button" onClick={() => own[0] && onGo(own[0].key)}>
                        Otwórz ↗
                      </button>
                    </div>
                    <PageView
                      pdf={pdf}
                      page={page}
                      zoom={zoom}
                      marks={found}
                      activeKey={found[0]?.key ?? null}
                      relatedKeys={found.map((mark) => mark.key)}
                      aim={view.aim}
                      interactive={false}
                      jumps={[]}
                      onPick={onPick}
                      onLeave={onLeave}
                      onGo={onGo}
                      onBeside={onBeside}
                    />
                  </div>
                );
              })}
          </div>
        </>
      ) : (
        <div className="views">
          <PageView
            pdf={pdf}
            page={view.page}
            zoom={zoom}
            marks={marksOn(view.page)}
            activeKey={view.activeKey}
            relatedKeys={related.filter((spot) => spot.page === view.page).map((spot) => spot.key)}
            aim={view.aim}
            interactive
            jumps={jumps}
            onPick={onPick}
            onLeave={onLeave}
            onGo={onGo}
            onBeside={onBeside}
          />
        </div>
      )}

      <p className="desc" role="status">
        {description()}
        {pinned && (
          <button type="button" className="unlock" onClick={onUnpin}>
            Odblokuj podgląd ×
          </button>
        )}
      </p>
    </>
  );
}
