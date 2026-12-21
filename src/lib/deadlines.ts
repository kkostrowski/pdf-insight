import type { Deadline } from '../../shared/schema';

// Wyliczanie terminu z reguły ("14 dni od zawarcia umowy") i daty zdarzenia początkowego.
// Model tylko wskazuje fragmenty dokumentu; rachunek robi ten kod, więc da się go sprawdzić.

/** Założenia rachunku, pokazywane przy każdym wyliczeniu. */
export const DEADLINE_ASSUMPTIONS =
  'Dni kalendarzowe liczone od dnia następnego po zdarzeniu; miesiące i lata kończą się w dniu o tym samym numerze (albo ostatniego dnia miesiąca). Bez przesuwania terminu z dnia wolnego od pracy.';

/** Zapisuje datę jako RRRR-MM-DD. */
function toIso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Dodaje okres do daty i zwraca ostatni dzień terminu albo null, gdy nie umiemy go policzyć
 * (dni robocze: aplikacja nie zna świąt, więc nie zgaduje).
 */
export function addPeriod(start: string, amount: number, unit: Deadline['unit']): string | null {
  const [year, month, day] = start.split('-').map(Number);
  if (unit === 'day' || unit === 'week') {
    return toIso(new Date(Date.UTC(year, month - 1, day + amount * (unit === 'week' ? 7 : 1))));
  }
  if (unit === 'month' || unit === 'year') {
    const months = amount * (unit === 'year' ? 12 : 1);
    // Dzień 0 następnego miesiąca to ostatni dzień miesiąca docelowego (np. 31 stycznia + 1 mies.).
    const lastDay = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
    return toIso(new Date(Date.UTC(year, month - 1 + months, Math.min(day, lastDay))));
  }
  return null;
}

/** Polska odmiana jednostki przy liczbie: "1 dzień", "3 miesiące", "14 dni". */
export function periodLabel(amount: number, unit: Deadline['unit']): string {
  const forms: Record<Deadline['unit'], [string, string, string]> = {
    day: ['dzień', 'dni', 'dni'],
    business_day: ['dzień roboczy', 'dni robocze', 'dni roboczych'],
    week: ['tydzień', 'tygodnie', 'tygodni'],
    month: ['miesiąc', 'miesiące', 'miesięcy'],
    year: ['rok', 'lata', 'lat'],
  };
  const few = amount % 10 >= 2 && amount % 10 <= 4 && (amount % 100 < 12 || amount % 100 > 14);
  return `${amount} ${forms[unit][amount === 1 ? 0 : few ? 1 : 2]}`;
}
