import { isCurrencyCode, isRealDate } from '../../shared/schema';

// Kontrola wyniku modelu z treścią dokumentu ("czy ta kwota naprawdę tam jest?").
// Modele potrafią podać liczbę, której w dokumencie nie ma, albo przypisać ją do złego
// miejsca. Dlatego kod sam szuka cytatu podanego przez model na wskazanej stronie,
// a potem czyta liczbę, walutę i datę z tego właśnie fragmentu.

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

/**
 * Ujednolica zapis: twarde spacje i końce wierszy stają się zwykłą spacją,
 * a znaki o tym samym znaczeniu (np. cyfry w indeksie górnym) dostają jedną postać.
 */
function flatten(text: string): string {
  return text.normalize('NFKC').replace(/\s+/g, ' ');
}

/**
 * Rozkłada zapis ze spacjami ("5 600 100") na wszystkie ciągi sąsiednich grup cyfr:
 * całość, "5 600", "600 100" i pojedyncze grupy. W wierszu tabeli sąsiednie komórki
 * ("5 600" sztuk i "100" procent) wyglądają jak jedna liczba i nie da się tego odróżnić.
 * Dzielimy tylko na granicach grup: 6320 nie "znajdzie się" w zapisie "163 200".
 */
function groupRuns(raw: string): Array<{ text: string; atEnd: boolean }> {
  const groups = raw.split(' ');
  const runs: Array<{ text: string; atEnd: boolean }> = [];
  for (let from = 0; from < groups.length; from++) {
    for (let to = from; to < groups.length; to++) {
      runs.push({ text: groups.slice(from, to + 1).join(' '), atEnd: to === groups.length - 1 });
    }
  }
  return runs;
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
    for (const run of groupRuns(match[0])) {
      for (const value of interpretations(run.text)) {
        found.add(value);
        // Mnożnik stoi za liczbą, więc dotyczy tylko ciągu sięgającego do jej końca.
        if (unit && run.atEnd) found.add(value * MULTIPLIERS[unit[1].toLowerCase()]);
      }
    }
  }
  return found;
}

/**
 * Czy liczba "value" występuje w tekście jako cała liczba (z tolerancją na zaokrąglenie groszy).
 * Porównujemy całe odczytane liczby, nigdy fragment ciągu cyfr.
 */
export function hasNumber(text: string, value: number): boolean {
  for (const candidate of numberCandidates(text)) {
    if (Math.abs(candidate - value) < 0.005) return true;
  }
  return false;
}

/** Składa datę RRRR-MM-DD i zwraca ją tylko wtedy, gdy taki dzień istnieje. */
function toIso(year: number, month: number, day: number): string | null {
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return isRealDate(iso) ? iso : null;
}

/**
 * Czy dokument zapisuje daty po amerykańsku (miesiąc/dzień/rok).
 * Dowodem jest zapis z ukośnikami, w którym druga liczba nie może być miesiącem ("3/25/2026").
 */
export function usesMonthFirstDates(text: string): boolean {
  for (const m of flatten(text).matchAll(/(?<!\d)(\d{1,2})\/(\d{1,2})\/\d{4}(?!\d)/g)) {
    if (Number(m[1]) <= 12 && Number(m[2]) > 12) return true;
  }
  return false;
}

/**
 * Czyta z tekstu wszystkie daty podane wprost: "15.05.2025", "2025-05-15",
 * "1 lipca 2025 r.", "May 9, 2025". Nie zgaduje dat z opisów typu "I kwartał 2027".
 *
 * Jeden zapis daje jedną datę. Kropki i myślniki to zawsze dzień.miesiąc.rok ("02.03.2026"
 * to 2 marca). Zapis z ukośnikami czytamy tak samo, chyba że dokument pisze daty po
 * amerykańsku (monthFirst) albo dzień.miesiąc dałby nieistniejący dzień.
 */
export function dateCandidates(text: string, monthFirst = false): Set<string> {
  const flat = flatten(text);
  const found = new Set<string>();
  const add = (iso: string | null) => {
    if (iso) found.add(iso);
  };

  for (const m of flat.matchAll(/(?<!\d)(\d{1,2})([./-])(\d{1,2})\2(\d{4})(?!\d)/g)) {
    const dayFirst = toIso(Number(m[4]), Number(m[3]), Number(m[1]));
    if (m[2] !== '/') add(dayFirst);
    else {
      const american = toIso(Number(m[4]), Number(m[1]), Number(m[3]));
      add(monthFirst ? (american ?? dayFirst) : (dayFirst ?? american));
    }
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

// ── Cytat i waluta ────────────────────────────────────────────────────────────

/**
 * Sprowadza tekst do samych słów i liczb rozdzielonych pojedynczą spacją.
 * Dzięki temu cytat da się odnaleźć mimo innego łamania wierszy, interpunkcji czy znaczników
 * układu. Symbole walut (€, $) zostają jako osobne "słowa".
 */
function plain(text: string): string {
  const words = text
    .normalize('NFKC')
    .replace(/\p{Sc}/gu, ' $& ')
    .replace(/[^\p{L}\p{N}\p{Sc}]+/gu, ' ')
    .trim();
  return ` ${words} `;
}

/**
 * Najdalej tyle znaków może dzielić części cytatu skróconego wielokropkiem.
 * Wystarcza na wiersz tabeli i na parę "nagłówek kolumny ... komórka" w kilkuwierszowej tabeli.
 */
const MAX_QUOTE_GAP = 500;

/** Ile znaków otoczenia cytatu oglądamy w poszukiwaniu waluty stojącej tuż obok liczby. */
const QUOTE_MARGIN = 24;

/**
 * Czy dopasowanie przecinałoby liczbę: "1 PLN" wewnątrz "21 PLN" albo "200 zł" wewnątrz
 * "163 200 zł". Takie trafienie nie jest cytatem, tylko przypadkową zbieżnością cyfr.
 */
function cutsNumber(text: string, at: number, needle: string): boolean {
  const before = text.slice(Math.max(0, at - 5), at);
  const after = text.slice(at + needle.length, at + needle.length + 5);
  const startsInside =
    /^\d/.test(needle) &&
    (/\d$/.test(before) || (/^\d{3}(?!\d)/.test(needle) && /\d $/.test(before)));
  const endsInside = /\d$/.test(needle) && (/^\d/.test(after) || /^ \d{3}(?!\d)/.test(after));
  return startsInside || endsInside;
}

/** Pierwsze wystąpienie "needle" od pozycji "from", które nie przecina liczby. -1, gdy brak. */
function indexOfWhole(text: string, needle: string, from: number): number {
  let at = text.indexOf(needle, from);
  while (at !== -1 && cutsNumber(text, at, needle)) at = text.indexOf(needle, at + 1);
  return at;
}

/**
 * Szuka cytatu w tekście strony. Zwraca cytat razem z najbliższym otoczeniem (waluta często
 * stoi tuż obok liczby) albo null, gdy cytatu na stronie nie ma.
 * Model czasem skraca cytat wielokropkiem ("E1 ... 27 675,00 zł"): wtedy każda część musi
 * stać na stronie, w tej samej kolejności i blisko poprzedniej.
 */
export function findQuote(pageText: string, quote: string): string | null {
  const haystack = plain(pageText);
  const lower = haystack.toLowerCase();
  const parts = quote
    .split(/\.{3,}|…/)
    .map((part) => plain(part).trim().toLowerCase())
    .filter(Boolean);
  if (parts.length === 0) return null;

  // Pierwsza część może stać na stronie kilka razy; próbujemy od każdego jej wystąpienia.
  for (
    let start = indexOfWhole(lower, parts[0], 0);
    start !== -1;
    start = indexOfWhole(lower, parts[0], start + 1)
  ) {
    let end = start + parts[0].length;
    const complete = parts.slice(1).every((part) => {
      const at = indexOfWhole(lower, part, end);
      if (at === -1 || at - end > MAX_QUOTE_GAP) return false;
      end = at + part.length;
      return true;
    });
    if (complete) {
      return haystack.slice(Math.max(0, start - QUOTE_MARGIN), end + QUOTE_MARGIN);
    }
  }
  return null;
}

/** Waluty zapisywane znakiem dolara: sam znak "$" nie mówi, o którą z nich chodzi. */
const DOLLARS = new Set(['USD', 'CAD', 'AUD', 'NZD', 'SGD', 'HKD']);

/**
 * Wypisuje waluty nazwane w tekście: kody ISO pisane wielkimi literami (PLN, EUR)
 * oraz zapisy potoczne: zł, złotych, euro, €, $, £.
 */
export function currenciesIn(text: string): Set<string> {
  const found = new Set<string>();
  const pattern = /(?<!\p{L})(?:zł(?:ot\p{L}*)?|euro|[A-Z]{3})(?!\p{L})|[€$£]/gu;
  for (const match of text.normalize('NFKC').matchAll(pattern)) {
    const word = match[0];
    if (word.startsWith('zł')) found.add('PLN');
    else if (word === 'euro' || word === '€') found.add('EUR');
    else if (word === '$') found.add('$');
    else if (word === '£') found.add('GBP');
    else if (isCurrencyCode(word)) found.add(word);
  }
  return found;
}

/**
 * Czy waluta podana przez model zgadza się z dokumentem.
 * Patrzymy coraz szerzej: sam cytat, jego najbliższe otoczenie, strona, cały dokument.
 * Rozstrzyga pierwszy zakres, w którym pada jakakolwiek waluta. W cytacie i tuż obok wystarczy,
 * że waluta tam jest. Ze strony i z dokumentu (np. nagłówek tabeli "kwoty w PLN") wolno ją
 * przejąć tylko wtedy, gdy jest tam jedyna: inaczej nie wiadomo, której dotyczy liczba.
 */
export function currencyAgrees(currency: string, scopes: string[]): boolean {
  const matches = (code: string) => code === currency || (code === '$' && DOLLARS.has(currency));
  for (const [index, scope] of scopes.entries()) {
    const found = [...currenciesIn(scope)];
    if (found.length === 0) continue;
    return found.some(matches) && (index < 2 || found.every(matches));
  }
  return false;
}
