import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist';
// "?url" każe Vite dołączyć plik workera do zbudowanej strony i podać jego adres.
// Ręcznie wpisana ścieżka przestałaby działać na GitHub Pages (pułapka z briefu).
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { AppError, type NativePage, type NativePiece } from './types';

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
 * Dla każdego kawałka tekstu zapamiętuje jego środek w skali 0–1000 od lewego górnego rogu,
 * żeby dało się go potem dopasować do bloków z OCR.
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
    pieces.push({
      str: item.str,
      x: (x / viewport.width) * 1000,
      y: (y / viewport.height) * 1000,
      eol: item.hasEOL,
    });
  }
  return { page: pageNumber, pieces };
}

/**
 * Rysuje stronę tak, jak widzi ją człowiek, i zwraca obraz JPEG zakodowany w base64.
 * Ten obraz idzie do OCR. Tekst ukryty w pliku (np. biały na białym) na obrazie nie istnieje,
 * więc OCR go nie odczyta, i właśnie po tym go rozpoznajemy.
 */
export async function renderPageJpeg(pdf: PDFDocumentProxy, pageNumber: number): Promise<string> {
  const page = await pdf.getPage(pageNumber);
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(2, RENDER_WIDTH / base.width) });

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const context = canvas.getContext('2d');
  if (!context) throw new AppError('Przeglądarka nie pozwoliła narysować strony dokumentu.');

  await page.render({ canvas, canvasContext: context, viewport }).promise;
  const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
  // Zwalniamy pamięć płótna od razu: duży PDF to wiele dużych obrazów.
  canvas.width = 0;
  canvas.height = 0;
  return dataUrl.slice(dataUrl.indexOf(',') + 1);
}
