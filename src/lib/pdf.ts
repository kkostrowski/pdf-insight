import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist';
// "?url" każe Vite dołączyć plik workera do zbudowanej strony i podać jego adres.
// Ręcznie wpisana ścieżka przestałaby działać na GitHub Pages (pułapka z briefu).
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { AppError, type NativePage, type NativePiece } from './types';
import { hasVisibleContent, isBlank } from './visibility';

// pdf.js czyta PDF w osobnym wątku (workerze), żeby strona się nie zawieszała.
GlobalWorkerOptions.workerSrc = workerUrl;

/** Szerokość obrazu strony wysyłanego do OCR, w pikselach. Zmierzone: wystarcza do odczytu. */
const RENDER_WIDTH = 1100;

/** Otwiera plik PDF. Zamienia typowe błędy pdf.js na komunikaty po polsku. */
export async function openPdf(file: File): Promise<PDFDocumentProxy> {
  try {
    return await getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    if (name === 'PasswordException') {
      throw new AppError('Ten PDF jest zabezpieczony hasłem. Wgraj wersję bez hasła.');
    }
    throw new AppError(
      'Nie udało się otworzyć pliku. PDF jest uszkodzony albo ma nietypowy format.',
    );
  }
}

/**
 * Czyta tekst jednej strony wprost z pliku (F-02).
 * Dla każdego kawałka tekstu zapamiętuje jego środek i prostokąt w skali 0–1000 od lewego
 * górnego rogu: środek służy do dopasowania do bloków z OCR, prostokąt do sprawdzenia,
 * czy w tym miejscu widać druk.
 */
export async function readNativePage(
  pdf: PDFDocumentProxy,
  pageNumber: number,
): Promise<NativePage> {
  const page = await pdf.getPage(pageNumber);
  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  const pieces: NativePiece[] = [];

  for (const item of content.items) {
    if (!('str' in item)) continue; // znaczniki struktury, nie tekst
    // PDF liczy współrzędne od lewego dolnego rogu; viewport przelicza je na układ ekranu
    // (od lewego górnego rogu) i uwzględnia obrót strony.
    const [x, y] = viewport.convertToViewportPoint(
      item.transform[4] + item.width / 2,
      item.transform[5] + item.height / 2,
    );
    // Cztery rogi kawałka. Tekst bywa obrócony, więc liczymy je z kierunku wiersza
    // (ux, uy), a prostokąt to najmniejszy obszar, który obejmuje wszystkie rogi.
    const [a, b, , , left, base] = item.transform as number[];
    const length = Math.hypot(a, b) || 1;
    const [ux, uy] = [a / length, b / length];
    const corners = [
      [left, base],
      [left + item.width * ux, base + item.width * uy],
      [left - item.height * uy, base + item.height * ux],
      [left + item.width * ux - item.height * uy, base + item.width * uy + item.height * ux],
    ].map(([px, py]) => viewport.convertToViewportPoint(px, py));
    const xs = corners.map((corner) => (corner[0] / viewport.width) * 1000);
    const ys = corners.map((corner) => (corner[1] / viewport.height) * 1000);
    pieces.push({
      str: item.str,
      x: (x / viewport.width) * 1000,
      y: (y / viewport.height) * 1000,
      eol: item.hasEOL,
      box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
    });
  }
  return { page: pageNumber, pieces };
}

/**
 * Rysuje stronę tak, jak widzi ją człowiek. Zwraca dwie rzeczy:
 *  - obraz JPEG zakodowany w base64, który idzie do OCR,
 *  - tekst strony z oznaczonymi kawałkami niewidocznymi: tam, gdzie plik ma tekst,
 *    a narysowana strona jest pusta (np. biały tekst na białym tle),
 *    oraz informację, czy na stronie cokolwiek widać (hasInk).
 */
export async function renderPage(
  pdf: PDFDocumentProxy,
  native: NativePage,
): Promise<{ image: string; native: NativePage }> {
  const page = await pdf.getPage(native.page);
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(2, RENDER_WIDTH / base.width) });

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const context = canvas.getContext('2d');
  if (!context) throw new AppError('Przeglądarka nie pozwoliła narysować strony dokumentu.');

  await page.render({ canvas, canvasContext: context, viewport }).promise;
  const raster = context.getImageData(0, 0, canvas.width, canvas.height);
  // Sprawdzamy tylko kawałki z literą lub cyfrą: sam przecinek czy kreska mają za mało druku.
  const pieces = native.pieces.map((piece) =>
    piece.box && /[\p{L}\p{N}]/u.test(piece.str) && isBlank(raster, piece.box)
      ? { ...piece, invisible: true }
      : piece,
  );
  const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
  // Zwalniamy pamięć płótna od razu: duży PDF to wiele dużych obrazów.
  canvas.width = 0;
  canvas.height = 0;
  const hasInk = hasVisibleContent(raster);
  return { image: dataUrl.slice(dataUrl.indexOf(',') + 1), native: { ...native, pieces, hasInk } };
}
