import type { Box } from './locate';

// Podświetlenia w podglądzie PDF mogą na siebie nachodzić: długi cytat rozbieżności często
// obejmuje kwotę albo datę, która ma własne podświetlenie. Te funkcje pilnują, żeby każde
// z nich dało się wskazać i żeby było widać, co jeszcze leży w tym samym miejscu.

/** Pole prostokąta w skali strony 0–1000. */
const area = (box: Box) => Math.max(0, box[2] - box[0]) * Math.max(0, box[3] - box[1]);

/** Czy dwa prostokąty mają wspólny obszar (samo zetknięcie krawędzi się nie liczy). */
export function boxesOverlap(a: Box, b: Box): boolean {
  return (
    Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 1 &&
    Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 1
  );
}

/**
 * Warstwa podświetlenia: im mniejszy prostokąt, tym wyżej leży. Dzięki temu krótkie
 * podświetlenie (kwota) nie chowa się pod długim (cytat rozbieżności) i oba można wskazać.
 */
export function layerOf(box: Box): number {
  return 1000 - Math.min(999, Math.round(area(box) / 100));
}

/** Inne podświetlenia tej samej strony, które nachodzą na wskazane. */
export function marksAt<T extends { key: string; page: number; boxes: Box[] }>(
  active: T,
  marks: T[],
): T[] {
  return marks.filter(
    (other) =>
      other.key !== active.key &&
      other.page === active.page &&
      other.boxes.some((box) => active.boxes.some((own) => boxesOverlap(box, own))),
  );
}
