import { describe, expect, it } from 'vitest';
import { hasVisibleContent, isBlank, type Raster } from './visibility';

/** Biały obraz 100 x 100 pikseli; "ink" maluje ciemny piksel w podanym punkcie. */
function whitePage(ink: Array<[number, number]> = []): Raster {
  const raster = { width: 100, height: 100, data: new Uint8ClampedArray(100 * 100 * 4).fill(255) };
  for (const [x, y] of ink) raster.data.fill(20, (y * 100 + x) * 4, (y * 100 + x) * 4 + 3);
  return raster;
}

describe('isBlank', () => {
  it('uznaje jednolity obszar za pusty', () => {
    expect(isBlank(whitePage(), [100, 100, 500, 200])).toBe(true);
  });

  it('jedna ciemna kropka w obszarze wystarczy, żeby nie był pusty', () => {
    const raster = whitePage([[30, 15]]);
    expect(isBlank(raster, [100, 100, 500, 200])).toBe(false);
    expect(isBlank(raster, [600, 600, 900, 700])).toBe(true); // druk jest gdzie indziej
  });

  it('prawie biały tekst na białym tle jest niewidoczny', () => {
    const raster = whitePage();
    raster.data.fill(248, (15 * 100 + 30) * 4, (15 * 100 + 30) * 4 + 3);
    expect(isBlank(raster, [100, 100, 500, 200])).toBe(true);
  });

  it('nie orzeka o zbyt małym obszarze', () => {
    expect(isBlank(whitePage(), [100, 100, 110, 110])).toBe(false);
  });
});

describe('hasVisibleContent: czy na całej stronie cokolwiek widać', () => {
  it('jednolita strona jest pusta, także gdy jest szara', () => {
    expect(hasVisibleContent(whitePage())).toBe(false);
    const grey = { width: 50, height: 50, data: new Uint8ClampedArray(50 * 50 * 4).fill(128) };
    expect(hasVisibleContent(grey)).toBe(false);
  });

  it('pojedyncza kropka (szum skanera) to jeszcze nie treść', () => {
    expect(hasVisibleContent(whitePage([[30, 15]]))).toBe(false);
  });

  it('kilka ciemnych pikseli obok siebie, jak krótkie słowo, to już treść', () => {
    const word: Array<[number, number]> = [];
    for (let x = 20; x < 30; x++) word.push([x, 40], [x, 41]);
    expect(hasVisibleContent(whitePage(word))).toBe(true);
  });

  it('obraz bez pikseli nie ma treści', () => {
    expect(hasVisibleContent({ width: 0, height: 0, data: new Uint8ClampedArray(0) })).toBe(false);
  });
});
