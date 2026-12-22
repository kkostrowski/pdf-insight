import type { PageLayout } from '../lib/locate';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { useState, useRef, useEffect } from 'react';
import type { Analysis } from '../../shared/schema';
import { entriesOf, issueTitle } from '../lib/issues';
import { marksAt } from '../lib/overlap';
import { relatedSpots, toneOf, type Mark, type ReaderView, type Spot } from '../lib/targets';
import { PageView, type Jump } from './PageView';

interface Props {
  pdf: PDFDocumentProxy;
  analysis: Analysis;
  /** Wszystkie wskazywalne miejsca wyniku i te z nich, które udało się odnaleźć na stronach. */
  spots: Spot[];
  layouts: PageLayout[];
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
  onHold: () => void;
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
 * Ma dwa układy. Zwykle pokazuje cały przewijany dokument. Dla rozbieżności dzieli się w pionie na osobno
 * przewijane wycinki, po jednym na każdą stronę, na której leży jej źródło.
 * Na dole stoi opis tego, co jest wskazane, razem z cytatem.
 */
export function Reader({
  pdf,
  analysis,
  spots,
  layouts,
  marks,
  view,
  pinned,
  canUndo,
  onUndo,
  onPage,
  onPick,
  onLeave,
  onHold,
  onGo,
  onBeside,
  onUnpin,
  onShowResults,
}: Props) {
  const [zoom, setZoom] = useState(100);
  const [highlights, setHighlights] = useState(true);
  const total = pdf.numPages;
  const [reading, setReading] = useState(1);
  const currentPage = view.mode === 'issue' ? view.page : reading;
  const strip = useRef<HTMLDivElement>(null);
  // Odczytujemy stronę z położenia arkuszy, również po zamknięciu porównania
  // i zmianie szerokości. Pasek nawigacji nie wymusza powrotu do starego celu.
  useEffect(() => {
    const element = strip.current;
    if (!element) return;
    /** Ustala numer strony widocznej w górnej części okna przewijania. */
    function update() {
      if (!element || !element.clientHeight) return;
      const y =
        element.scrollTop +
        Math.min(element.clientHeight * 0.43, (element.firstElementChild?.clientHeight ?? 0) * 0.7);
      const here = Array.from(element.children).find(
        (child) => child instanceof HTMLElement && child.offsetTop + child.offsetHeight > y,
      );
      if (here instanceof HTMLElement) setReading(Number(here.dataset.page));
    }
    const observer = new ResizeObserver(update);
    observer.observe(element);
    if (element.firstElementChild) observer.observe(element.firstElementChild);
    element.addEventListener('scroll', update);
    update();
    return () => {
      element.removeEventListener('scroll', update);
      observer.disconnect();
    };
  }, [view.mode]);

  const issue =
    view.mode === 'issue' ? entriesOf(analysis).find((item) => item.id === view.issueId) : null;
  const comparison = view.mode === 'issue' ? view.comparison : undefined;
  const compared = comparison ? spots.filter((s) => comparison.keys.includes(s.key)) : [];
  const compareTone = issue ? toneOf(issue, analysis) : 'relation';
  const pages = Array.from(new Set((issue?.sources ?? compared).map((s) => s.page))).sort(
    (a, b) => a - b,
  );
  // Pokazujemy najwyżej cztery płótna naraz, także przy często powtarzanych nazwach.
  const [windowStart, setWindowStart] = useState({ aim: -1, start: 0 });
  const first = windowStart.aim === view.aim ? windowStart.start : 0;
  const activeSpot = spots.find((spot) => spot.key === view.activeKey);
  const activeMark =
    view.extra ??
    marks.find((mark) => mark.key === view.activeKey && mark.page === view.page) ??
    null;

  // Powiązania aktywnego miejsca: te z tej samej strony łączy linia, do pozostałych
  // prowadzą odnośniki na marginesie, po jednym na stronę.
  const related = view.activeKey ? relatedSpots(analysis, spots, view.activeKey) : [];
  // Kilka danych może leżeć w tym samym miejscu strony: ten sam blok skanu albo kwota
  // wewnątrz dłuższego cytatu rozbieżności. Pod podglądem wypisujemy je wszystkie do wyboru.
  const sameBox = activeMark ? marksAt(activeMark, marks) : [];
  const jumps: Jump[] = [];
  for (const spot of related) {
    if (spot.page !== view.page && !jumps.some((jump) => jump.page === spot.page)) {
      jumps.push({
        key: spot.key,
        page: spot.page,
        tone: spot.tone,
        uncertain: spot.uncertain || activeSpot?.uncertain,
      });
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
    return null;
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
          disabled={currentPage <= 1}
          onClick={() => onPage(currentPage - 1)}
          aria-label="Poprzednia strona"
        >
          ‹
        </button>
        <select
          value={currentPage}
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
          disabled={currentPage >= total}
          onClick={() => onPage(currentPage + 1)}
          aria-label="Następna strona"
        >
          ›
        </button>
        <button
          type="button"
          className="to-top"
          title="Wróć na pierwszą stronę"
          onClick={() => onPage(1)}
        >
          ↑ Do góry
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

      {issue || comparison ? (
        <>
          <div className={`backbar tone-${compareTone}`}>
            <b>{issue ? issueTitle(issue) : comparison?.title}</b>
            <button type="button" className="close" onClick={() => onPage(view.page)}>
              <span aria-hidden="true">×</span> Zamknij porównanie stron
            </button>
          </div>
          {pages.length > 4 && (
            <div className="bar">
              <button
                type="button"
                disabled={!first}
                onClick={() => setWindowStart({ aim: view.aim, start: first - 4 })}
              >
                ← Poprzednie
              </button>
              <span>
                {first + 1}–{Math.min(first + 4, pages.length)} z {pages.length} stron
              </span>
              <button
                type="button"
                disabled={first + 4 >= pages.length}
                onClick={() => setWindowStart({ aim: view.aim, start: first + 4 })}
              >
                Następne →
              </button>
            </div>
          )}
          <div className={`views tone-${compareTone}`}>
            {pages.slice(first, first + 4).map((page) => {
              const own = (issue ? spots.filter((s) => s.owner === issue.id) : compared).filter(
                (s) => s.page === page,
              );
              const found = marks.filter(
                (mark) => mark.page === page && own.some((s) => s.key === mark.key),
              );
              return (
                <div className="pane" key={page}>
                  <div className="bar">
                    <b>s. {page}</b>
                    <span>
                      {own
                        .map(
                          (spot) =>
                            (spot.uncertain ? 'Możliwe dopasowanie · ' : '') +
                            '„' +
                            spot.quote +
                            '”',
                        )
                        .join(' · ')}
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
        <div
          className="scroller continuous"
          aria-label="Przewijany dokument"
          role="region"
          tabIndex={0}
          ref={strip}
        >
          {Array.from({ length: total }, (_, i) => {
            const page = i + 1;
            const target = view.page === page;
            return (
              <PageView
                key={page}
                pdf={pdf}
                page={page}
                zoom={zoom}
                marks={marksOn(page)}
                activeKey={target ? view.activeKey : null}
                relatedKeys={
                  highlights
                    ? related.filter((spot) => spot.page === page).map((spot) => spot.key)
                    : []
                }
                aim={view.aim}
                destination={target && view.aim !== -1}
                layout={target ? layouts.find((l) => l.page === page) : undefined}
                showLinks={highlights}
                interactive
                jumps={target && highlights ? jumps.slice(0, 4) : []}
                onPick={onPick}
                onLeave={onLeave}
                onHold={onHold}
                onGo={onGo}
                onBeside={onBeside}
              />
            );
          })}
        </div>
      )}

      <p
        hidden={!issue && !activeSpot && !activeMark && !view.note && !pinned}
        className="desc"
        role="status"
        onMouseEnter={onHold}
        onFocus={onHold}
        onMouseLeave={onLeave}
        onBlur={onLeave}
      >
        {description()}
        {highlights && jumps.length > 4 && <span> · +{jumps.length - 4} poza kartką </span>}
        {highlights &&
          jumps.map((jump) => (
            <button type="button" className="unlock" key={jump.key} onClick={() => onGo(jump.key)}>
              s. {jump.page} ↗
            </button>
          ))}
        {sameBox.length > 0 && (
          <span className="overlap">
            {' '}
            W tym miejscu także:
            {sameBox.slice(0, 8).map((other) => (
              <button
                key={other.key}
                type="button"
                className="unlock"
                onClick={() => onPick(other.key, true)}
              >
                {other.label}
              </button>
            ))}
            {sameBox.length > 8 && <span> +{sameBox.length - 8}</span>}
          </span>
        )}
        {pinned && (
          <button type="button" className="unlock" onClick={onUnpin}>
            Odblokuj podgląd ×
          </button>
        )}
      </p>
    </>
  );
}
