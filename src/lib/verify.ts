import { isRealDate } from '../../shared/schema';

// Kontrola wyniku modelu z treścią dokumentu ("czy ta kwota naprawdę tam jest?").
// Modele potrafią podać liczbę, której w dokumencie nie ma. Dlatego kod sam czyta liczby
// i daty z tekstu strony wskazanej przez model i sprawdza, czy wartość się tam znajduje.

/** Słowa mnożące liczbę: "3,6 mln" to 3 600 000. */
const MULTIPLIERS: Record<string, number> = {
  tys: 1e3,
  mln: 1e6,
  mld: 1e9,
  thousand: 1e3,
  million: 1e6,
  billion: 1e9,
};

/** Nazwy miesięcy po polsku (mianownik i dopełniacz) i po angielsku. */
const MONTHS: Record<string, number> = {};
[
  'styczeń stycznia january jan',
  'luty lutego february feb',
  'marzec marca march mar',
  'kwiecień kwietnia april apr',
  'maj maja may',
  'czerwiec czerwca june jun',
  'lipiec lipca july jul',
  'sierpień sierpnia august aug',
  'wrzesień września september sep sept',
  'październik października october oct',
  'listopad listopada november nov',
  'grudzień grudnia december dec',
].forEach((names, index) => {
  for (const name of names.split(' ')) MONTHS[name] = index + 1;
});

/**
 * Zwraca możliwe wartości jednego zapisu liczby.
 * "148200,00" to 148200. "12,500" jest dwuznaczne (12,5 po polsku albo 12500 po angielsku),
 * więc zwracamy obie możliwości: wystarczy, że jedna zgodzi się z wartością od modelu.
 */
function interpretations(raw: string): number[] {
  const compact = raw.replace(/ /g, '');
  const lastSeparator = Math.max(compact.lastIndexOf(','), compact.lastIndexOf('.'));
  if (lastSeparator === -1) return [Number(compact)];
  const whole = compact.slice(0, lastSeparator).replace(/[.,]/g, '');
  const fraction = compact.slice(lastSeparator + 1);
  const values = [Number(`${whole}.${fraction}`)];
  if (fraction.length === 3) values.push(Number(whole + fraction));
  return values;
}

/** Ujednolica odstępy: twarde spacje i końce wierszy stają się zwykłą spacją. */
function flatten(text: string): string {
  return text.replace(/[\s\u00a0\u202f]+/g, ' ');
}

/**
 * Czyta z tekstu wszystkie liczby w zapisie polskim i angielskim.
 * Obsługuje "148 200,00" (spacje co trzy cyfry), "1,250.00", liczby rozbite między wiersze
 * ("317" na końcu wiersza i "400,00" na początku następnego) oraz mnożniki ("3,6 mln").
 */
export function numberCandidates(text: string): Set<number> {
  const flat = flatten(text);
  const found = new Set<number>();
  const pattern =
    /\d{1,3}(?: \d{3})+(?:[.,]\d+)?|\d{1,3}(?:[.,]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?/g;
  for (const match of flat.matchAll(pattern)) {
    const after = flat.slice(match.index + match[0].length, match.index + match[0].length + 12);
    const unit = /^ ?(tys|mln|mld|thousand|million|billion)/i.exec(after);
    for (const value of interpretations(match[0])) {
      found.add(value);
      if (unit) found.add(value * MULTIPLIERS[unit[1].toLowerCase()]);
    }
  }
  return found;
}

/** Czy liczba "value" występuje w tekście (z tolerancją na zaokrąglenie groszy). */
export function hasNumber(text: string, value: number): boolean {
  for (const candidate of numberCandidates(text)) {
    if (Math.abs(candidate - value) < 0.005) return true;
  }
  // Zapas na liczby sklejone w tabeli, np. "5 600 100%" (5 600 sztuk i 100%):
  // usuwamy odstępy między cyframi i szukamy samych cyfr wartości.
  if (Number.isInteger(value) && Math.abs(value) >= 1000) {
    return flatten(text)
      .replace(/(\d) (?=\d)/g, '$1')
      .includes(String(Math.abs(value)));
  }
  return false;
}

/** Składa datę RRRR-MM-DD i zwraca ją tylko wtedy, gdy taki dzień istnieje. */
function toIso(year: number, month: number, day: number): string | null {
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return isRealDate(iso) ? iso : null;
}

/**
 * Czyta z tekstu wszystkie daty podane wprost: "15.05.2025", "2025-05-15",
 * "1 lipca 2025 r.", "May 9, 2025". Nie zgaduje dat z opisów typu "I kwartał 2027".
 */
export function dateCandidates(text: string): Set<string> {
  const flat = flatten(text);
  const found = new Set<string>();
  const add = (iso: string | null) => {
    if (iso) found.add(iso);
  };

  for (const m of flat.matchAll(/(?<!\d)(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?!\d)/g)) {
    add(toIso(Number(m[3]), Number(m[2]), Number(m[1]))); // dzień.miesiąc.rok (zapis europejski)
    add(toIso(Number(m[3]), Number(m[1]), Number(m[2]))); // miesiąc/dzień/rok (zapis amerykański)
  }
  for (const m of flat.matchAll(/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g)) {
    add(toIso(Number(m[1]), Number(m[2]), Number(m[3])));
  }
  for (const m of flat.matchAll(/(?<!\d)(\d{1,2})\.? (\p{L}+)\.? (\d{4})(?!\d)/gu)) {
    const month = MONTHS[m[2].toLowerCase()];
    if (month) add(toIso(Number(m[3]), month, Number(m[1])));
  }
  for (const m of flat.matchAll(/(\p{L}+)\.? (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})(?!\d)/gu)) {
    const month = MONTHS[m[1].toLowerCase()];
    if (month) add(toIso(Number(m[3]), month, Number(m[2])));
  }
  return found;
}
