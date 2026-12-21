import { describe, expect, it } from 'vitest';
import { isBlank, type Raster } from './visibility';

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
