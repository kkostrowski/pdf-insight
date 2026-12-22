import { describe, expect, it } from 'vitest';
import { packJpegsAsPdf, readJpegInfo } from './pdfPack';
import { fakeJpeg } from './testJpeg';

describe('readJpegInfo', () => {
  it('czyta wymiary i liczbę kanałów z ramki, pomijając wcześniejsze segmenty', () => {
    expect(readJpegInfo(fakeJpeg(1100, 1557))).toEqual({
      width: 1100,
      height: 1557,
      components: 3,
    });
    expect(readJpegInfo(fakeJpeg(300, 200, 1))).toEqual({ width: 300, height: 200, components: 1 });
  });

  it('odrzuca dane, które nie są zwykłym JPEG-iem', () => {
    expect(readJpegInfo(Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d]))).toBeNull(); // "%PDF-"
    expect(readJpegInfo(new Uint8Array(0))).toBeNull();
    expect(readJpegInfo(Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]))).toBeNull(); // bez ramki
    expect(readJpegInfo(fakeJpeg(100, 100, 4))).toBeNull(); // CMYK
    expect(readJpegInfo(fakeJpeg(0, 100))).toBeNull();
    // Ucięty w połowie segmentu.
    expect(readJpegInfo(fakeJpeg(100, 100).slice(0, 12))).toBeNull();
  });
});

describe('packJpegsAsPdf', () => {
  const text = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1');

  it('robi jedną stronę na obraz, w rozmiarze obrazu i w podanej kolejności', () => {
    const pdf = text(packJpegsAsPdf([fakeJpeg(1100, 1557), fakeJpeg(800, 600, 1)]));
    expect(pdf.startsWith('%PDF-1.4\n')).toBe(true);
    expect(pdf.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(pdf).toContain('/Type /Pages /Count 2 /Kids [3 0 R 6 0 R]');
    expect(pdf.indexOf('/MediaBox [0 0 1100 1557]')).toBeLessThan(
      pdf.indexOf('/MediaBox [0 0 800 600]'),
    );
    expect(pdf).toContain('q 1100 0 0 1557 0 0 cm /Img Do Q');
    expect(pdf).toContain('/ColorSpace /DeviceRGB');
    expect(pdf).toContain('/ColorSpace /DeviceGray');
    expect(pdf.match(/\/Filter \/DCTDecode/g)).toHaveLength(2);
  });

  it('wkłada bajty JPEG bez zmian i podaje ich dokładną długość', () => {
    const jpeg = fakeJpeg(640, 480, 3, 500);
    const pdf = packJpegsAsPdf([jpeg, fakeJpeg(10, 10)]);
    const at = Buffer.from(pdf).indexOf(Buffer.from(jpeg));
    expect(at).toBeGreaterThan(0);
    expect(text(pdf.slice(0, at))).toContain(`/Length ${jpeg.length} >>\nstream\n`);
    expect(text(pdf.slice(at + jpeg.length, at + jpeg.length + 10))).toBe('\nendstream');
  });

  it('nie zawiera tekstu ani czcionek: usługa OCR musi czytać z obrazu', () => {
    const pdf = text(packJpegsAsPdf([fakeJpeg(100, 100), fakeJpeg(100, 100)]));
    expect(pdf).not.toMatch(/\/Font|BT\s|Tj|TJ/);
  });

  it('tabela położeń wskazuje początek każdego obiektu', () => {
    const pdf = text(packJpegsAsPdf([fakeJpeg(100, 100), fakeJpeg(200, 100), fakeJpeg(300, 100)]));
    const xrefAt = Number(/startxref\n(\d+)\n%%EOF/.exec(pdf)?.[1]);
    expect(pdf.slice(xrefAt, xrefAt + 5)).toBe('xref\n');
    const rows = pdf.slice(xrefAt).match(/^\d{10} 00000 n $/gm) ?? [];
    // Katalog, lista stron i trzy obiekty na każdą z trzech stron.
    expect(rows).toHaveLength(11);
    rows.forEach((row, index) => {
      const offset = Number(row.slice(0, 10));
      expect(pdf.slice(offset, offset + `${index + 1} 0 obj`.length)).toBe(`${index + 1} 0 obj`);
    });
    expect(pdf).toContain('/Size 12 /Root 1 0 R');
  });

  it('zgłasza błąd, gdy któryś obraz nie jest JPEG-iem', () => {
    expect(() => packJpegsAsPdf([fakeJpeg(100, 100), Uint8Array.from([1, 2, 3])])).toThrow();
  });
});
