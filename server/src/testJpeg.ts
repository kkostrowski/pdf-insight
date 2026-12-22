// Pomoc do testów: udawany obraz JPEG. Nie jest częścią działającego serwera.

/**
 * Najmniejszy "plik JPEG" potrzebny w testach: początek obrazu, opcjonalny segment dodatkowy,
 * ramka z wymiarami i koniec. Prawdziwych pikseli nie ma, bo kod czyta tylko nagłówek.
 */
export function fakeJpeg(width: number, height: number, components = 3, filler = 0): Uint8Array {
  const extra = [0xff, 0xe0, 0x00, 0x04, 0x4a, 0x46];
  const frame = [0xff, 0xc0, 0x00, 0x0b, 0x08, height >> 8, height & 255, width >> 8, width & 255];
  const body = [...frame, components, 0x01, 0x11, 0x00, 0xff, 0xda, 0x00, 0x02];
  return Uint8Array.from([0xff, 0xd8, ...extra, ...body, ...new Array(filler).fill(7), 0xff, 0xd9]);
}
