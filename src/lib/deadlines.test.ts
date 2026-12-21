import { describe, expect, it } from 'vitest';
import { addPeriod, periodLabel } from './deadlines';

describe('addPeriod', () => {
  it('dodaje dni i tygodnie, także przez koniec miesiąca i roku', () => {
    expect(addPeriod('2025-05-10', 14, 'day')).toBe('2025-05-24');
    expect(addPeriod('2025-12-20', 30, 'day')).toBe('2026-01-19');
    expect(addPeriod('2025-05-10', 2, 'week')).toBe('2025-05-24');
  });

  it('dodaje miesiące i lata, a gdy takiego dnia nie ma, bierze ostatni dzień miesiąca', () => {
    expect(addPeriod('2025-05-10', 3, 'month')).toBe('2025-08-10');
    expect(addPeriod('2025-01-31', 1, 'month')).toBe('2025-02-28');
    expect(addPeriod('2024-02-29', 1, 'year')).toBe('2025-02-28');
    expect(addPeriod('2025-11-15', 2, 'month')).toBe('2026-01-15');
  });

  it('nie liczy dni roboczych', () => {
    expect(addPeriod('2025-05-10', 5, 'business_day')).toBeNull();
  });
});

describe('periodLabel', () => {
  it('odmienia jednostkę po polsku', () => {
    expect(periodLabel(1, 'day')).toBe('1 dzień');
    expect(periodLabel(14, 'day')).toBe('14 dni');
    expect(periodLabel(3, 'month')).toBe('3 miesiące');
    expect(periodLabel(12, 'month')).toBe('12 miesięcy');
    expect(periodLabel(22, 'week')).toBe('22 tygodnie');
    expect(periodLabel(5, 'year')).toBe('5 lat');
  });
});
