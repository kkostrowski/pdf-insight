// Kontrola na pikselach: czy w miejscu, gdzie plik PDF ma tekst, na obrazie strony widać druk.
// Tekst biały na białym albo zakryty prostokątem istnieje w pliku, ale człowiek go nie widzi.
// Ten sprawdzian nie potrzebuje OCR, więc działa także wtedy, gdy usługa OCR zawiedzie.

/** Obraz strony jako tablica pikseli (po 4 liczby na piksel: czerwony, zielony, niebieski, krycie). */
export interface Raster {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/** Od jakiej części pikseli różnych od tła uznajemy, że na stronie coś widać (ok. jedno słowo). */
const MIN_INK_SHARE = 0.0002;

/** O ile składowa koloru musi odbiegać od tła, żeby piksel liczyć jako druk, a nie szum skanu. */
const INK_CONTRAST = 60;

/**
 * Czy na obrazie całej strony cokolwiek widać. Tło to średni kolor strony; liczymy piksele,
 * które wyraźnie od niego odbiegają. Pojedyncze kropki (szum skanera) nie wystarczą.
 * Służy do odróżnienia naprawdę pustej strony od strony, na której OCR niczego nie oddał.
 */
export function hasVisibleContent(raster: Raster): boolean {
  const pixels = raster.width * raster.height;
  if (pixels === 0) return false;
  const mean = [0, 0, 0];
  for (let at = 0; at < raster.data.length; at += 4) {
    for (let channel = 0; channel < 3; channel++) mean[channel] += raster.data[at + channel];
  }
  for (let channel = 0; channel < 3; channel++) mean[channel] /= pixels;
  let ink = 0;
  for (let at = 0; at < raster.data.length; at += 4) {
    for (let channel = 0; channel < 3; channel++) {
      if (Math.abs(raster.data[at + channel] - mean[channel]) > INK_CONTRAST) {
        ink += 1;
        break;
      }
    }
  }
  return ink / pixels >= MIN_INK_SHARE;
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
