import type { Box } from './locate';

/** Każda etykieta zajmuje wolne miejsce na kartce, przy prawej lub lewej krawędzi.
 * Współrzędne w pikselach. Gdy oba brzegi są zajęte, odnośnik zostaje pod dokumentem. */
export function marginSlots(
  width: number,
  height: number,
  boxes: Box[],
  anchor: number,
  ink: Box[] = [],
) {
  const used = boxes.map(([x, y, r, b]) => [
    (x * width) / 1000,
    (y * height) / 1000,
    (r * width) / 1000,
    (b * height) / 1000,
  ]);
  // Zwracana funkcja szuka miejsca na jedną etykietę o podanej szerokości i wysokości,
  // najbliżej wskazanej wysokości (anchor), i zapamiętuje je jako zajęte dla następnych.
  return (w: number, h: number) => {
    if (width < w + 12 || height < h + 12) return null;
    const near = Math.max(6, Math.min(height - h - 6, anchor - h / 2));
    let spare = null;
    for (let delta = 0; delta < height; delta += 6) {
      if (spare && delta > 130) break;
      for (const top of delta ? [near + delta, near - delta] : [near]) {
        if (top < 6 || top + h > height - 6) continue;
        for (const left of [width - w - 6, 6]) {
          if (
            used.some(
              ([x, y, r, b]) => left < r + 6 && left + w > x - 6 && top < b + 6 && top + h > y - 6,
            )
          )
            continue;
          const textUnderLabel = ink.some(
            ([x, y, r, b]) =>
              left < (r * width) / 1000 &&
              left + w > (x * width) / 1000 &&
              top < (b * height) / 1000 &&
              top + h > (y * height) / 1000,
          );
          if (textUnderLabel) {
            spare ??= { left, top, width: w, height: h };
            continue;
          }
          used.push([left, top, left + w, top + h]);
          return { left, top, width: w, height: h };
        }
      }
    }
    if (spare) used.push([spare.left, spare.top, spare.left + w, spare.top + h]);
    return spare;
  };
}
