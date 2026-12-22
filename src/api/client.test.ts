import { describe, expect, it } from 'vitest';
import { batchBySize } from './client';

describe('batchBySize', () => {
  const size = (item: number) => item;

  it('dzieli na paczki nie większe niż limit i zachowuje kolejność', () => {
    expect(batchBySize([4, 4, 4, 4, 4], size, 10)).toEqual([[4, 4], [4, 4], [4]]);
  });

  it('element większy niż limit dostaje własną paczkę', () => {
    expect(batchBySize([3, 50, 3], size, 10)).toEqual([[3], [50], [3]]);
  });

  it('wszystko w jednej paczce, gdy mieści się w limicie', () => {
    expect(batchBySize([1, 2, 3], size, 10)).toEqual([[1, 2, 3]]);
    expect(batchBySize([], size, 10)).toEqual([]);
  });

  it('pilnuje też liczby elementów w paczce', () => {
    expect(batchBySize([1, 1, 1, 1, 1], size, 100, 2)).toEqual([[1, 1], [1, 1], [1]]);
  });
});
