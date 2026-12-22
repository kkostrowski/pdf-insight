import { it, expect } from 'vitest';
import { marginSlots } from './margins';

it('omija zaznaczenia i wcześniej ułożone odnośniki', () => {
  const next = marginSlots(500, 700, [[820, 0, 1000, 1000]], 350);
  const a = next(60, 54),
    b = next(60, 54);
  expect(a?.left).toBe(6);
  expect(Math.abs(a!.top - b!.top)).toBeGreaterThanOrEqual(60);
});
it('nie zasłania strony zajętej przez blok OCR', () => {
  expect(marginSlots(350, 480, [[0, 0, 1000, 1000]], 30)(62, 54)).toBeNull();
});
it('mieści opis i przycisk przy dolnej krawędzi strony', () => {
  const next = marginSlots(350, 480, [], 480);
  expect(next(210, 66)?.top).toBe(408);
  expect(next(62, 54)?.left).toBe(6);
});
