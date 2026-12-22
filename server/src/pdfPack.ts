// Pakowanie obrazów stron do jednego pliku PDF.
// Usługa OCR przyjmuje plik wielostronicowy, a jedno żądanie z 15 stronami trwa krócej niż
// 15 osobnych. Obrazy JPEG wkładamy do PDF bez zmian: ani jednego piksela nie przeliczamy,
// więc jakość jest dokładnie ta, którą narysowała przeglądarka. Plik zawiera wyłącznie
// obrazy (po jednym na stronę) i żadnej warstwy tekstowej: usługa musi przeczytać to,
// co widać, a nie tekst zapisany w pliku.

/** Wymiary i liczba kanałów koloru obrazu JPEG. */
export interface JpegInfo {
  width: number;
  height: number;
  /** 1 = odcienie szarości, 3 = kolor. */
  components: number;
}

/**
 * Czyta wymiary obrazu z nagłówka JPEG. Plik JPEG to ciąg segmentów: każdy zaczyna się
 * bajtem 0xFF i numerem rodzaju, a po nich stoi długość segmentu. Wymiary są w segmencie
 * "początek ramki" (SOF). Zwraca null, gdy dane nie są zwykłym JPEG-iem 8-bitowym
 * w szarości albo w kolorze: takiego obrazu nie wysyłamy do usługi.
 */
export function readJpegInfo(bytes: Uint8Array): JpegInfo | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let at = 2;
  while (at + 3 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1];
    // Bajt wypełnienia przed właściwym numerem segmentu.
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // Segmenty bez długości (znaczniki restartu i początek obrazu).
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      at += 2;
      continue;
    }
    // Koniec obrazu albo początek danych pikseli: ramki już nie będzie.
    if (marker === 0xd9 || marker === 0xda) return null;
    const length = (bytes[at + 2] << 8) | bytes[at + 3];
    if (length < 2) return null;
    const isFrame =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) {
      if (at + 9 >= bytes.length) return null;
      const precision = bytes[at + 4];
      const height = (bytes[at + 5] << 8) | bytes[at + 6];
      const width = (bytes[at + 7] << 8) | bytes[at + 8];
      const components = bytes[at + 9];
      const supported = precision === 8 && (components === 1 || components === 3);
      return supported && width > 0 && height > 0 ? { width, height, components } : null;
    }
    at += 2 + length;
  }
  return null;
}

/** Zamienia tekst z samych znaków ASCII na bajty. */
function ascii(text: string): Uint8Array {
  return Uint8Array.from(text, (char) => char.charCodeAt(0));
}

/**
 * Składa plik PDF, w którym każda strona jest jednym z podanych obrazów JPEG, w tej samej
 * kolejności. Strona ma rozmiar obrazu w pikselach, a obraz wypełnia ją w całości.
 * Bajty JPEG trafiają do pliku nietknięte (filtr DCTDecode oznacza "to jest JPEG").
 * Zgłasza błąd, gdy któryś obraz nie jest obsługiwanym JPEG-iem.
 *
 * Budowa pliku: nagłówek, obiekty ponumerowane od 1 (katalog, lista stron, a dla każdej
 * strony trzy obiekty: strona, polecenie narysowania obrazu i sam obraz), tabela z położeniem
 * każdego obiektu w pliku (xref) i stopka wskazująca tę tabelę.
 */
export function packJpegsAsPdf(jpegs: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let size = 0;
  const push = (part: Uint8Array | string) => {
    const bytes = typeof part === 'string' ? ascii(part) : part;
    parts.push(bytes);
    size += bytes.length;
  };
  /** Zaczyna kolejny obiekt i zapamiętuje, w którym miejscu pliku stoi. */
  const object = (body: string) => {
    offsets.push(size);
    push(`${offsets.length} 0 obj\n${body}`);
  };

  // Drugi wiersz nagłówka to cztery bajty spoza ASCII: znak dla programów, że plik jest binarny.
  push('%PDF-1.4\n');
  push(Uint8Array.from([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  const pageIds = jpegs.map((_, index) => 3 + index * 3);
  object('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  object(
    `<< /Type /Pages /Count ${jpegs.length} /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] >>\nendobj\n`,
  );
  jpegs.forEach((jpeg, index) => {
    const info = readJpegInfo(jpeg);
    if (!info) throw new Error(`Obraz ${index + 1} nie jest obsługiwanym plikiem JPEG.`);
    const { width, height } = info;
    const pageId = pageIds[index];
    const draw = `q ${width} 0 0 ${height} 0 0 cm /Img Do Q`;
    object(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] ` +
        `/Resources << /XObject << /Img ${pageId + 2} 0 R >> >> /Contents ${pageId + 1} 0 R >>\nendobj\n`,
    );
    object(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream\nendobj\n`);
    object(
      `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} ` +
        `/ColorSpace /${info.components === 1 ? 'DeviceGray' : 'DeviceRGB'} /BitsPerComponent 8 ` +
        `/Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`,
    );
    push(jpeg);
    push('\nendstream\nendobj\n');
  });

  const xrefAt = size;
  const rows = offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  push(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n${rows}`);
  push(`trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`);

  const file = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    file.set(part, at);
    at += part.length;
  }
  return file;
}
