import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { boundsOf, type Box } from '../lib/locate';
import type { Mark } from '../lib/targets';

/** Odnośnik na marginesie strony do powiązanego miejsca na innej stronie. */
export interface Jump {
  key: string;
  page: number;
  tone: Mark['tone'];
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
  onGo,
  onBeside,
}: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  // Szerokość marginesu po prawej stronie arkusza, w którym stoją odnośniki do innych stron.
  // Na telefonie marginesu nie ma: odnośniki leżą wtedy na prawym brzegu samej strony.
  const [gutter, setGutter] = useState(0);
  const [ratio, setRatio] = useState(A4_RATIO);
  const height = width * ratio;

  // Szerokość arkusza na ekranie: zmienia się z oknem, suwakiem podziału i powiększeniem.
  useEffect(() => {
    const element = sheet.current;
    if (!element) return;
    const observer = new ResizeObserver((entries) => {
      const sheetWidth = Math.round(entries[0].contentRect.width);
      setWidth(sheetWidth);
      setGutter((element.parentElement?.clientWidth ?? sheetWidth) - sheetWidth);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Rysowanie strony. Krótka zwłoka sprawia, że przy przeciąganiu suwaka albo szybkim
  // przechodzeniu po wierszach nie zaczynamy rysowań, które zaraz byłyby nieaktualne.
  useEffect(() => {
    if (width === 0) return;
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
  }, [pdf, page, width]);

  // Po zamknięciu podglądu zwalniamy pamięć płótna.
  useEffect(() => {
    const element = canvas.current;
    return () => {
      if (element) {
        element.width = 0;
        element.height = 0;
      }
    };
  }, [page]);

  // Najnowsze podświetlenia trzymamy pod ręką dla przewijania poniżej. Samo najechanie
  // kursorem na podświetlenie zmienia aktywne miejsce, ale nie może przesuwać strony.
  const latest = useRef({ marks, activeKey });
  useLayoutEffect(() => {
    latest.current = { marks, activeKey };
  });

  // Przewijanie do aktywnego miejsca: po zmianie strony, na żądanie (aim) i po zmianie rozmiaru.
  const aimed = useRef('');
  useLayoutEffect(() => {
    const element = scroller.current;
    const paper = sheet.current;
    if (!element || !paper || width === 0) return;
    const mark = latest.current.marks.find((entry) => entry.key === latest.current.activeKey);
    const bounds = mark ? boundsOf(mark.boxes) : null;
    const request = `${page}|${aim}`;
    if (bounds) {
      element.scrollTop = Math.max(
        0,
        paper.offsetTop + (bounds[1] / 1000) * height - element.clientHeight * 0.42,
      );
      element.scrollLeft = Math.max(0, (bounds[0] / 1000) * width - element.clientWidth / 2);
    } else if (aimed.current !== request) {
      element.scrollTop = 0;
    }
    aimed.current = request;
  }, [page, aim, width, height]);

  const active = marks.find((mark) => mark.key === activeKey);
  const bounds = active ? boundsOf(active.boxes) : null;
  // Punkt, z którego wychodzą linie: prawa krawędź aktywnego miejsca.
  const from = bounds
    ? { x: (bounds[2] / 1000) * width, y: ((bounds[1] + bounds[3]) / 2000) * height }
    : null;
  /** Wysokość, na której stoi odnośnik numer "index" na marginesie. */
  const jumpTop = (index: number) =>
    from
      ? Math.max(29, Math.min(height - 30, from.y + (index - (jumps.length - 1) / 2) * 62))
      : 60 + index * 62;

  return (
    <div
      className="scroller"
      ref={scroller}
      role="group"
      tabIndex={0}
      aria-label={`Strona ${page} dokumentu`}
    >
      <div className="book" style={{ width: `${zoom}%` }} onMouseLeave={onLeave}>
        <div className="sheet" ref={sheet} style={{ aspectRatio: String(1 / ratio) }}>
          <canvas key={page} ref={canvas} />
          {marks.flatMap((mark) => {
            const hot = mark.key === activeKey || relatedKeys.includes(mark.key);
            const className = [
              `hit tone-${mark.tone}`,
              mark.tone === 'confirmed' || mark.tone === 'possible' ? 'is-risk' : '',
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
                  style={placement(box)}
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
        {interactive && (from || jumps.length > 0) && (
          <div className="rays">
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
                        opacity="0.58"
                        fill="none"
                      />
                    );
                  })}
                {jumps.map((jump, index) => {
                  // Linia kończy się na lewej krawędzi odnośnika (odnośnik ma 59 px szerokości).
                  const targetX = width + gutter - 59;
                  const targetY = jumpTop(index);
                  return (
                    <path
                      key={jump.key}
                      className={`tone-${jump.tone}`}
                      d={`M${from.x} ${from.y} C${from.x + 36} ${from.y} ${targetX - 55} ${targetY} ${targetX} ${targetY}`}
                      stroke="var(--mark)"
                      strokeWidth="1.8"
                      opacity="0.58"
                      fill="none"
                    />
                  );
                })}
              </svg>
            )}
            {jumps.map((jump, index) => (
              <div
                key={jump.key}
                className={`jump tone-${jump.tone}`}
                style={{ top: jumpTop(index) - 26 }}
              >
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
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
