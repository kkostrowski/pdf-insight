import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { marginSlots } from '../lib/margins';
import { boundsOf, type Box, type PageLayout } from '../lib/locate';
import { layerOf } from '../lib/overlap';
import type { Mark } from '../lib/targets';

/** Odnośnik na marginesie strony do powiązanego miejsca na innej stronie. */
export interface Jump {
  key: string;
  page: number;
  tone: Mark['tone'];
  uncertain?: boolean;
}

interface Props {
  pdf: PDFDocumentProxy;
  page: number;
  /** Powiększenie w procentach szerokości okna podglądu. */
  zoom: number;
  /** Podświetlenia tej strony (pusta lista, gdy są wyłączone). */
  marks: Mark[];
  activeKey: string | null;
  /** Klucze miejsc wyróżnionych razem z aktywnym (powiązane, leżące na tej samej stronie). */
  relatedKeys: string[];
  /** Zmiana tej liczby przewija stronę do aktywnego miejsca. */
  aim: number;
  /** false: wycinek tylko do oglądania (podświetlenia nie reagują na kursor, nie ma linii). */
  interactive: boolean;
  jumps: Jump[];
  onPick: (key: string, pin: boolean) => void;
  onLeave: () => void;
  onHold?: () => void;
  destination?: boolean;
  layout?: PageLayout;
  showLinks?: boolean;
  onGo: (key: string) => void;
  onBeside: (key: string) => void;
}

/** Największa szerokość rysowanej strony w pikselach: ogranicza zużycie pamięci przy powiększeniu. */
const MAX_RENDER_WIDTH = 2400;

/** Proporcje kartki A4, używane, zanim poznamy wymiary prawdziwej strony. */
const A4_RATIO = 842 / 595;

/** Zamienia prostokąt w skali 0–1000 na położenie w procentach arkusza (z małym zapasem). */
function placement(box: Box): CSSProperties {
  return {
    left: `${box[0] / 10 - 0.12}%`,
    top: `${box[1] / 10 - 0.08}%`,
    width: `${(box[2] - box[0]) / 10 + 0.24}%`,
    height: `${(box[3] - box[1]) / 10 + 0.16}%`,
  };
}

/**
 * Jedna strona dokumentu narysowana przez pdf.js, z podświetleniami na wierzchu.
 * Strona rysuje się dopiero, gdy jest potrzebna; zmiana strony albo rozmiaru przerywa
 * poprzednie rysowanie, a po zamknięciu zwalniamy pamięć płótna.
 * Nic tu nie pyta modelu AI: podświetlenia wynikają z danych policzonych wcześniej.
 */
export function PageView({
  pdf,
  page,
  zoom,
  marks,
  activeKey,
  relatedKeys,
  aim,
  interactive,
  jumps,
  onPick,
  onLeave,
  onHold,
  destination,
  layout,
  showLinks,
  onGo,
  onBeside,
}: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  const [visible, setVisible] = useState(!interactive);
  // Poza sąsiedztwem ekranu zachowujemy miejsce kartki bez płótna.
  useEffect(() => {
    const paper = sheet.current;
    if (!interactive || !paper) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), {
      root: paper.closest('.continuous'),
      rootMargin: '600px 0px',
    });
    observer.observe(paper);
    return () => observer.disconnect();
  }, [interactive]);
  const [ratio, setRatio] = useState(A4_RATIO);
  const height = width * ratio;

  // Szerokość arkusza na ekranie: zmienia się z oknem, suwakiem podziału i powiększeniem.
  useEffect(() => {
    const element = sheet.current;
    if (!element) return;
    const observer = new ResizeObserver((entries) => {
      const sheetWidth = Math.round(entries[0].contentRect.width);
      setWidth(sheetWidth);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Rysowanie strony. Krótka zwłoka sprawia, że przy przeciąganiu suwaka albo szybkim
  // przechodzeniu po wierszach nie zaczynamy rysowań, które zaraz byłyby nieaktualne.
  useEffect(() => {
    if (width === 0 || !visible) return;
    let cancelled = false;
    let task: RenderTask | null = null;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const pdfPage = await pdf.getPage(page);
          if (cancelled) return;
          const base = pdfPage.getViewport({ scale: 1 });
          setRatio(base.height / base.width);
          const density = Math.min(window.devicePixelRatio || 1, 2);
          const pixels = Math.min(MAX_RENDER_WIDTH, width * density);
          const viewport = pdfPage.getViewport({ scale: pixels / base.width });
          // Rysujemy na boku i dopiero gotowy obraz przenosimy na ekran: bez migania.
          const buffer = document.createElement('canvas');
          buffer.width = Math.round(viewport.width);
          buffer.height = Math.round(viewport.height);
          const context = buffer.getContext('2d');
          if (!context) return;
          task = pdfPage.render({ canvas: buffer, canvasContext: context, viewport });
          await task.promise;
          const target = canvas.current;
          if (!cancelled && target) {
            target.width = buffer.width;
            target.height = buffer.height;
            target.getContext('2d')?.drawImage(buffer, 0, 0);
          }
          buffer.width = 0;
          buffer.height = 0;
        } catch {
          // Przerwane rysowanie nie jest błędem: zaczęło się nowsze.
        }
      })();
    }, 60);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      task?.cancel();
    };
  }, [pdf, page, width, visible]);

  // Po zamknięciu podglądu zwalniamy pamięć płótna.
  useEffect(() => {
    const element = canvas.current;
    return () => {
      if (element) {
        element.width = 0;
        element.height = 0;
      }
    };
  }, [page, visible]);

  // Najnowsze podświetlenia trzymamy pod ręką dla przewijania poniżej. Samo najechanie
  // kursorem na podświetlenie zmienia aktywne miejsce, ale nie może przesuwać strony.
  const latest = useRef({ marks, activeKey });
  useLayoutEffect(() => {
    latest.current = { marks, activeKey };
  });

  // Przewijanie do aktywnego miejsca: po zmianie strony, na żądanie (aim) i po zmianie rozmiaru.
  const aimed = useRef('');
  useLayoutEffect(() => {
    const paper = sheet.current;
    const element = interactive ? paper?.closest<HTMLElement>('.continuous') : scroller.current;
    if (interactive && !destination) return;
    if (!element || !paper || width === 0) return;
    const mark = latest.current.marks.find((entry) => entry.key === latest.current.activeKey);
    const bounds = mark ? boundsOf(mark.boxes) : null;
    const request = `${page}|${aim}`;
    const offset =
      paper.getBoundingClientRect().top - element.getBoundingClientRect().top + element.scrollTop;
    if (interactive && aimed.current === request) return;
    if (bounds) {
      element.scrollTop = Math.max(
        0,
        offset + (bounds[1] / 1000) * height - element.clientHeight * 0.42,
      );
      element.scrollLeft = Math.max(0, (bounds[0] / 1000) * width - element.clientWidth / 2);
    } else if (aimed.current !== request) {
      element.scrollTop = Math.max(0, offset - 6);
      element.scrollLeft = 0;
    }
    aimed.current = request;
  }, [page, aim, width, height, interactive, destination]);

  const active = marks.find((mark) => mark.key === activeKey);
  const bounds = active ? boundsOf(active.boxes) : null;
  // Punkt, z którego wychodzą linie: prawa krawędź aktywnego miejsca.
  const from = bounds
    ? { x: (bounds[2] / 1000) * width, y: ((bounds[1] + bounds[3]) / 2000) * height }
    : null;
  // Preferuj puste miejsce, także poza tekstem bez podświetlenia.
  const textBoxes =
    active && layout
      ? layout.pieces.flatMap((piece) => (piece.box && piece.str.trim() ? [piece.box] : []))
      : [];
  const ink = textBoxes.length ? textBoxes : layout?.blocks?.map((block) => block.box);
  const place = marginSlots(
    width,
    height,
    marks.flatMap((mark) => mark.boxes),
    from?.y ?? 0,
    ink,
  );
  const links = jumps.map((jump) => ({ jump, slot: place(62, 54) }));
  const context = active && from ? place(Math.min(252, Math.round(width * 0.62)), 62) : null;
  /** Rysuje wygiętą linię od aktywnego podświetlenia do etykiety albo odnośnika na marginesie. */
  function ray(
    slot: NonNullable<typeof context>,
    tone: Mark['tone'],
    key: string,
    uncertain = false,
  ) {
    if (!from || !bounds) return null;
    const left = slot.left === 6;
    const x = left ? slot.left + slot.width : slot.left;
    const y = slot.top + slot.height / 2;
    const start = left ? (bounds[0] * width) / 1000 : from.x;
    const bend = start + (left ? -22 : 22);
    return (
      <path
        key={key}
        className={'tone-' + tone}
        d={`M${start} ${from.y} C${bend} ${from.y} ${bend} ${y} ${x} ${y}`}
        stroke="var(--mark)"
        strokeWidth="1.8"
        strokeDasharray={uncertain ? '5 4' : undefined}
        opacity="0.74"
        fill="none"
      />
    );
  }

  return (
    <div
      className={interactive ? 'page-slot' : 'scroller'}
      data-page={page}
      ref={scroller}
      role="group"
      tabIndex={interactive ? undefined : 0}
      aria-label={`Strona ${page} dokumentu`}
    >
      <div
        className="book"
        style={{ width: `${zoom}%` }}
        onMouseLeave={interactive ? onLeave : undefined}
      >
        <div className="sheet" ref={sheet} style={{ aspectRatio: String(1 / ratio) }}>
          {visible && <canvas key={page} ref={canvas} />}
          {visible &&
            marks.flatMap((mark) => {
              const hot = mark.key === activeKey || relatedKeys.includes(mark.key);
              const className = [
                `hit tone-${mark.tone}`,
                mark.tone === 'confirmed' || mark.tone === 'possible' ? 'is-risk' : '',
                mark.uncertain ? 'tentative' : '',
                hot ? 'is-hot' : '',
                mark.key === activeKey ? 'is-key' : '',
              ]
                .filter(Boolean)
                .join(' ');
              return mark.boxes.map((box, index) =>
                interactive ? (
                  <button
                    type="button"
                    key={`${mark.key}-${index}`}
                    className={className}
                    data-key={mark.key}
                    onMouseLeave={onLeave}
                    onBlur={onLeave}
                    // Mniejsze podświetlenie leży wyżej, żeby dłuższe go nie zasłaniało.
                    style={{ ...placement(box), zIndex: layerOf(box) }}
                    aria-label={`${mark.label}. Cytat: ${mark.quote}`}
                    // Jedno miejsce to często kilka prostokątów; klawiaturą wystarczy pierwszy.
                    tabIndex={index === 0 ? 0 : -1}
                    onMouseEnter={() => onPick(mark.key, false)}
                    onFocus={() => onPick(mark.key, false)}
                    onClick={() => onPick(mark.key, true)}
                  />
                ) : (
                  <div key={`${mark.key}-${index}`} className={className} style={placement(box)} />
                ),
              );
            })}
        </div>
        {interactive && showLinks && (from || jumps.length > 0) && (
          <div
            className="rays"
            onMouseEnter={onHold}
            onMouseLeave={onLeave}
            onFocus={onHold}
            onBlur={onLeave}
          >
            {from && active && (
              <svg aria-hidden="true">
                {marks
                  .filter((mark) => relatedKeys.includes(mark.key))
                  .map((mark) => {
                    const other = boundsOf(mark.boxes);
                    if (!other) return null;
                    const x = (other[2] / 1000) * width;
                    const y = ((other[1] + other[3]) / 2000) * height;
                    const side = Math.min(width - 5, Math.max(from.x, x) + 23);
                    return (
                      <path
                        key={mark.key}
                        className={`tone-${active.tone}`}
                        d={`M${from.x} ${from.y} C${side} ${from.y} ${side} ${y} ${x} ${y}`}
                        stroke="var(--mark)"
                        strokeWidth="1.8"
                        strokeDasharray={mark.uncertain || active.uncertain ? '5 4' : undefined}
                        opacity="0.58"
                        fill="none"
                      />
                    );
                  })}
                {links.map(
                  ({ jump, slot }) => slot && ray(slot, jump.tone, jump.key, jump.uncertain),
                )}
                {context && ray(context, active.tone, 'context', active.uncertain)}
              </svg>
            )}
            {active && context && (
              <div
                className={'context-label tone-' + active.tone}
                style={context}
                title={active.label}
              >
                <span>{active.label}</span>
              </div>
            )}
            {links.map(
              ({ jump, slot }) =>
                slot && (
                  <div key={jump.key} className={'jump tone-' + jump.tone} style={slot}>
                    <button
                      type="button"
                      title={`Przejdź do strony ${jump.page}`}
                      onClick={() => onGo(jump.key)}
                    >
                      s. {jump.page} ↗
                    </button>
                    <button
                      type="button"
                      title={`Otwórz stronę ${jump.page} obok`}
                      onClick={() => onBeside(jump.key)}
                    >
                      Obok ⧉
                    </button>
                  </div>
                ),
            )}
          </div>
        )}
      </div>
    </div>
  );
}
