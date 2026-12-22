import { describe, expect, it } from 'vitest';
import type { Box } from './locate';
import { boxesOverlap, layerOf, marksAt } from './overlap';

const mark = (key: string, page: number, ...boxes: Box[]) => ({ key, page, boxes });

describe('nachodzące na siebie podświetlenia', () => {
  it('rozpoznaje wspólny obszar, ale nie samo zetknięcie krawędzi', () => {
    expect(boxesOverlap([100, 100, 400, 120], [300, 105, 350, 118])).toBe(true);
    expect(boxesOverlap([100, 100, 400, 120], [100, 120, 400, 140])).toBe(false);
    expect(boxesOverlap([100, 100, 200, 120], [200, 100, 300, 120])).toBe(false);
  });

  it('mniejsze podświetlenie leży wyżej niż większe', () => {
    expect(layerOf([300, 105, 350, 118])).toBeGreaterThan(layerOf([100, 100, 900, 160]));
    expect(layerOf([0, 0, 1000, 1000])).toBeGreaterThan(0);
  });

  it('wypisuje wszystko, co leży w tym samym miejscu strony', () => {
    const long = mark('r1:0', 2, [100, 100, 900, 120], [100, 120, 500, 140]);
    const inside = mark('a3', 2, [300, 122, 380, 138]);
    const same = mark('d2', 2, [100, 100, 900, 120], [100, 120, 500, 140]);
    const apart = mark('a4', 2, [100, 400, 200, 420]);
    const otherPage = mark('a5', 3, [300, 122, 380, 138]);
    const all = [long, inside, same, apart, otherPage];
    expect(marksAt(long, all).map((entry) => entry.key)).toEqual(['a3', 'd2']);
    expect(marksAt(inside, all).map((entry) => entry.key)).toEqual(['r1:0', 'd2']);
    expect(marksAt(apart, all)).toEqual([]);
  });
});
