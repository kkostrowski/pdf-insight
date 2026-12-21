// Kontrola na pikselach: czy w miejscu, gdzie plik PDF ma tekst, na obrazie strony widać druk.
// Tekst biały na białym albo zakryty prostokątem istnieje w pliku, ale człowiek go nie widzi.
// Ten sprawdzian nie potrzebuje OCR, więc działa także wtedy, gdy usługa OCR zawiedzie.

/** Obraz strony jako tablica pikseli (po 4 liczby na piksel: czerwony, zielony, niebieski, krycie). */
export interface Raster {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/** O ile mogą różnić się składowe koloru, żeby obszar nadal uznać za jednolity. */
const COLOR_TOLERANCE = 12;

/**
 * Czy prostokąt (w skali 0–1000) jest na obrazie jednolitą plamą, czyli nie ma w nim druku.
 * Porównujemy każdy piksel z pierwszym pikselem obszaru. Jedna wyraźnie inna kropka
 * wystarczy, żeby uznać, że coś tam widać. Dla zbyt małego obszaru nie orzekamy (false).
 */
export function isBlank(raster: Raster, box: [number, number, number, number]): boolean {
  const left = Math.max(0, Math.floor((box[0] / 1000) * raster.width));
  const top = Math.max(0, Math.floor((box[1] / 1000) * raster.height));
  const right = Math.min(raster.width, Math.ceil((box[2] / 1000) * raster.width));
  const bottom = Math.min(raster.height, Math.ceil((box[3] / 1000) * raster.height));
  if (right - left < 3 || bottom - top < 3) return false;

  const first = (top * raster.width + left) * 4;
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const at = (y * raster.width + x) * 4;
      for (let channel = 0; channel < 3; channel++) {
        if (Math.abs(raster.data[at + channel] - raster.data[first + channel]) > COLOR_TOLERANCE) {
          return false;
        }
      }
    }
  }
  return true;
}
