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
 * Rola przecinka i kropki w liczbach dokumentu, ustalona z zapisów, które da się
 * przeczytać tylko w jeden sposób (patrz numberStyle).
 */
export interface NumberStyle {
  /** Znaki, które w tym dokumencie na pewno grupują tysiące. */
  thousands: Set<string>;
  /** Znaki, które w tym dokumencie na pewno oddzielają ułamek. */
  decimal: Set<string>;
}

/**
 * Czyta zapis z kilkoma znakami ("1,250,000", "1.250,00"). Taki zapis ma jedno odczytanie:
 * powtarzający się znak grupuje tysiące, a inny znak na końcu oddziela ułamek. Grupy muszą
 * mieć po trzy cyfry; zapis, który tego nie spełnia ("1,25,000"), nie jest dla nas liczbą (null).
 */
function readGrouped(
  compact: string,
): { value: number; thousands: string; decimal: string | null } | null {
  const marks = compact.replace(/\d/g, '');
  const groups = compact.split(/[.,]/);
  const thousands = marks[0];
  const last = marks[marks.length - 1];
  const decimal = last === thousands ? null : last;
  const whole = decimal ? groups.slice(0, -1) : groups;
  const valid =
    [...marks.slice(0, -1)].every((mark) => mark === thousands) &&
    /^[1-9]\d{0,2}$/.test(whole[0]) &&
    whole.slice(1).every((group) => group.length === 3);
  if (!valid) return null;
  const fraction = decimal ? `.${groups[groups.length - 1]}` : '';
  return { value: Number(whole.join('') + fraction), thousands, decimal };
}

/**
 * Ustala, jak dokument zapisuje liczby. Dowodem są tylko zapisy jednoznaczne:
 *  - "1,250,000" albo "1,250.00": pierwszy znak grupuje tysiące, a inny znak na końcu to ułamek,
 *  - jedna albo dwie cyfry po znaku w liczbie stojącej przy walucie albo procencie
 *    ("12,50 zł", "3.5%"): ten znak oddziela ułamek.
 * Daty, godziny i numery punktów ("12.03.2026", "15.00", "2.1") dowodem nie są.
 */
export function numberStyle(text: string): NumberStyle {
  const style: NumberStyle = { thousands: new Set(), decimal: new Set() };
  const flat = flatten(text);
  for (const token of flat.matchAll(/(?<![\d.,])\d+(?:[.,]\d+)+(?![.,]?\d)/g)) {
    const marks = token[0].replace(/\d/g, '');
    if (marks.length > 1) {
      const grouped = readGrouped(token[0]);
      if (grouped) style.thousands.add(grouped.thousands);
      if (grouped?.decimal) style.decimal.add(grouped.decimal);
      continue;
    }
    if (token[0].split(marks)[1].length > 2) continue;
    const end = token.index + token[0].length;
    const after = /^ ?(\S+)/.exec(flat.slice(end, end + 12))?.[1] ?? '';
    const before =
      /(\S+) ?$/.exec(flat.slice(Math.max(0, token.index - 8), token.index))?.[1] ?? '';
    if (after.startsWith('%') || currenciesIn(after).size > 0 || currenciesIn(before).size > 0) {
      style.decimal.add(marks);
    }
  }
  return style;
}

/**
 * Rozstrzyga, czym w tym dokumencie jest znak w zapisie typu "1,250": grupą tysięcy czy
 * ułamkiem. Najpierw liczy się dowód o tym samym znaku. Gdy go nie ma, rozstrzyga drugi znak:
 * dokument ma jeden znak ułamka, więc jeśli ułamki pisze kropką, przecinek grupuje tysiące.
 * Brak dowodu albo dowody sprzeczne: null (nie zgadujemy).
 */
function roleOf(mark: string, style: NumberStyle): 'thousands' | 'decimal' | null {
  const other = mark === ',' ? '.' : ',';
  const groups = style.thousands.has(mark);
  const splits = style.decimal.has(mark);
  if (groups !== splits) return groups ? 'thousands' : 'decimal';
  if (groups || style.thousands.has(other) === style.decimal.has(other)) return null;
  return style.decimal.has(other) ? 'thousands' : 'decimal';
}

/**
 * Zwraca możliwe wartości jednego zapisu liczby.
 * "148200,00" to 148200, "1,250,000" to 1250000 (nigdy 1250). Dwuznaczny jest tylko zapis
 * z jednym znakiem i dokładnie trzema cyframi po nim: "12,500" to 12,5 po polsku albo 12500
 * po angielsku. Bez "style" zwracamy obie możliwości (do luźnych porównań tekstu). Ze "style"
 * zostaje tylko odczytanie zgodne z zapisem liczb w dokumencie, a gdy dokument tego nie
 * rozstrzyga: żadne. Nie patrzymy przy tym na wartość podaną przez model.
 */
function interpretations(raw: string, style?: NumberStyle): number[] {
  const compact = raw.replace(/ /g, '');
  const marks = compact.replace(/\d/g, '');
  if (marks.length === 0) return [Number(compact)];
  if (marks.length > 1) {
    const grouped = readGrouped(compact);
    return grouped ? [grouped.value] : [];
  }
  const [whole, fraction] = compact.split(marks);
  const asFraction = Number(`${whole}.${fraction}`);
  if (fraction.length !== 3 || !/^[1-9]\d{0,2}$/.test(whole)) return [asFraction];
  const asThousands = Number(whole + fraction);
  if (!style) return [asFraction, asThousands];
  const role = roleOf(marks, style);
  if (role === null) return [];
  return [role === 'thousands' ? asThousands : asFraction];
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
 * "offset" to miejsce ciągu w całym zapisie.
 */
function groupRuns(raw: string): Array<{ text: string; offset: number; atEnd: boolean }> {
  const groups = raw.split(' ');
  const runs: Array<{ text: string; offset: number; atEnd: boolean }> = [];
  let offset = 0;
  for (let from = 0; from < groups.length; from++) {
    for (let to = from; to < groups.length; to++) {
      runs.push({
        text: groups.slice(from, to + 1).join(' '),
        offset,
        atEnd: to === groups.length - 1,
      });
    }
    offset += groups[from].length + 1;
  }
  return runs;
}

/** Jedno wystąpienie liczby w tekście: jej możliwe wartości i miejsce (początek, koniec). */
interface NumberSpan {
  values: number[];
  start: number;
  end: number;
}

/**
 * Czyta z ujednoliconego tekstu wszystkie liczby w zapisie polskim i angielskim, razem
 * z ich położeniem. Obsługuje "148 200,00" (spacje co trzy cyfry), "1,250.00", liczby rozbite
 * między wiersze ("317" na końcu wiersza i "400,00" na początku następnego) oraz mnożniki
 * ("3,6 mln").
 */
function numberSpans(flat: string): NumberSpan[] {
  const spans: NumberSpan[] = [];
  const pattern =
    /\d{1,3}(?: \d{3})+(?:[.,]\d+)?|\d{1,3}(?:[.,]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?/g;
  for (const match of flat.matchAll(pattern)) {
    const after = flat.slice(match.index + match[0].length, match.index + match[0].length + 12);
    const unit = /^ ?(tys|mln|mld|thousand|million|billion)/i.exec(after);
    for (const run of groupRuns(match[0])) {
      const values = interpretations(run.text);
      // Mnożnik stoi za liczbą, więc dotyczy tylko ciągu sięgającego do jej końca.
      if (unit && run.atEnd) {
        values.push(...values.map((value) => value * MULTIPLIERS[unit[1].toLowerCase()]));
      }
      const start = match.index + run.offset;
      spans.push({ values, start, end: start + run.text.length });
    }
  }
  return spans;
}

/** Czy tekst wymienia słowo-mnożnik (tys, mln, mld, thousand, million, billion) jako osobny wyraz. */
export function mentionsMultiplier(text: string): boolean {
  return /(?<!\p{L})(?:tys|mln|mld|thousand|million|billion)(?!\p{L})/iu.test(text);
}

/**
 * Rozwija kwotę zapisaną z mnożnikiem do pełnej wartości: dla cytatu "38,4 mld zł" i wartości
 * 38,4 od modelu zwraca 38 400 000 000. Model czasem przepisuje samą liczbę sprzed mnożnika,
 * a "38,4 PLN" to zupełnie inna kwota niż ta w dokumencie.
 * Rozwijamy tylko wtedy, gdy nie ma wątpliwości: w cytacie jest dokładnie jedna kwota
 * z mnożnikiem i walutą, waluta zgadza się z podaną przez model, liczba przed mnożnikiem to
 * dokładnie wartość od modelu i ta sama liczba nie stoi w cytacie drugi raz bez mnożnika.
 * W każdym innym razie zwraca null (wtedy wartość zostaje bez zmian i bez potwierdzenia).
 * Zgodność z samą stroną dokumentu sprawdza osobno supportsAmount.
 */
export function expandedAmount(quote: string, value: number, currency: string): number | null {
  const flat = flatten(quote);
  const amounts = [
    ...flat.matchAll(
      /(?<![\d.,])(\d+(?:[.,]\d+)?) *(tys|mln|mld|thousand|million|billion)\.? *(zł|PLN|USD|EUR|€)(?!\p{L})/giu,
    ),
  ];
  if (amounts.length !== 1 || value <= 0) return null;
  const [whole, raw, unit, symbol] = amounts[0];
  const code =
    symbol === '€' ? 'EUR' : symbol.toLowerCase() === 'zł' ? 'PLN' : symbol.toUpperCase();
  const readings = interpretations(raw);
  if (code !== currency || readings.length !== 1 || readings[0] !== value) return null;
  if (hasNumber(flat.replace(whole, ''), value)) return null;
  // Zaokrąglamy do groszy, żeby mnożenie ułamka nie zostawiło ogona typu 0,30000000004.
  const cents = Math.round(value * MULTIPLIERS[unit.toLowerCase()] * 100);
  return Number.isSafeInteger(cents) ? cents / 100 : null;
}

/**
 * Czy w miejscu cytatu na stronie stoi dokładnie kwota "value", czytana jako cała liczba.
 * Sam cytat tego nie dowodzi: model może go urwać w środku liczby ("500 PLN" z zapisu
 * "271 300 PLN") albo tuż przed mnożnikiem ("4,2" z zapisu "4,2 mln zł"). Dlatego czytamy
 * liczby z tekstu strony, a nie z cytatu: bierzemy tylko te, które w całości mieszczą się
 * w cytacie, i każdą razem z mnożnikiem stojącym za nią na stronie (także już poza cytatem).
 * Liczba ze znakiem procentu to nie kwota. Zapis dwuznaczny ("2,400": dwa i cztery dziesiąte
 * albo dwa tysiące czterysta) czytamy tak, jak dokument zapisuje inne liczby ("style").
 * Gdy dokument tego nie rozstrzyga, kwota zostaje bez potwierdzenia.
 * Pozycje cytatu odnoszą się do tekstu po normalizacji NFKC, więc tak samo czytamy stronę.
 */
export function supportsAmount(
  pageText: string,
  match: QuoteMatch,
  value: number,
  style: NumberStyle,
): boolean {
  const text = pageText.normalize('NFKC');
  const parts = match.parts ?? [match];
  // Cała liczba: grupy po trzy cyfry oddzielone odstępem albo znakiem, potem ewentualny ułamek.
  const pattern =
    /\d{1,3}(?:\s+\d{3}(?!\d))+(?:[.,]\d+)?|\d{1,3}(?:[.,]\d{3}(?!\d))+(?:[.,]\d+)?|\d+(?:[.,]\d+)?/gu;
  for (const token of text.matchAll(pattern)) {
    const start = token.index;
    if (start >= match.end) break;
    const end = start + token[0].length;
    if (!parts.some((part) => part.start <= start && end <= part.end)) continue;
    const after = text.slice(end, end + 32).trimStart();
    if (after.startsWith('%')) continue;
    const unit = /^(tys|mln|mld|thousand|million|billion)(?!\p{L})/iu.exec(after);
    const factor = unit ? MULTIPLIERS[unit[1].toLowerCase()] : 1;
    const readings = interpretations(flatten(token[0]), style);
    if (readings.some((reading) => Math.abs(reading * factor - value) < 0.005)) return true;
  }
  return false;
}

/** Zbiór wszystkich liczb odczytanych z tekstu (patrz numberSpans). */
export function numberCandidates(text: string): Set<number> {
  return new Set(numberSpans(flatten(text)).flatMap((span) => span.values));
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

/** Miejsce cytatu w tekście strony: pozycje pierwszego i ostatniego znaku (koniec wyłącznie). */
export interface QuoteMatch {
  start: number;
  end: number;
  /**
   * Części cytatu skróconego wielokropkiem, każda z własnym położeniem. Podgląd dokumentu
   * podświetla wtedy same części, a nie wszystko, co stoi między nimi.
   */
  parts?: Array<{ start: number; end: number }>;
}

/**
 * Sprowadza tekst do samych słów i liczb (małymi literami) rozdzielonych pojedynczą spacją
 * i zapamiętuje, z którego miejsca tekstu pochodzi każdy znak. Dzięki temu cytat da się
 * odnaleźć mimo innego łamania wierszy czy interpunkcji, a potem wskazać jego dokładne
 * położenie na stronie. Symbole walut (€, $) zostają jako osobne "słowa".
 */
function wordsOf(text: string): { words: string; at: number[] } {
  let words = ' ';
  const at = [0];
  for (const token of text.matchAll(/[\p{L}\p{N}]+|\p{Sc}/gu)) {
    const lower = token[0].toLowerCase();
    // Zamiana na małe litery prawie nigdy nie zmienia długości słowa; gdy zmieni, nadmiarowe
    // znaki wskazują na ostatnią literę tego słowa.
    for (let index = 0; index < lower.length; index++) {
      at.push(token.index + Math.min(index, token[0].length - 1));
    }
    words += `${lower} `;
    at.push(token.index + token[0].length);
  }
  return { words, at };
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
 * "glued" mówi, czy dwa słowa po obu stronach odstępu są na stronie jedną liczbą, czyli
 * dzieli je sam odstęp albo znak grupy cyfr. W zapisie "100% 271 300,00 zł" liczbę 271 300
 * poprzedza "100", ale stoi między nimi znak procentu, więc to dwie osobne liczby.
 */
function cutsNumber(
  text: string,
  at: number,
  needle: string,
  glued: (space: number) => boolean,
): boolean {
  const before = text.slice(Math.max(0, at - 5), at);
  const after = text.slice(at + needle.length, at + needle.length + 5);
  const startsInside =
    /^\d/.test(needle) &&
    (/\d$/.test(before) || (/^\d{3}(?!\d)/.test(needle) && /\d $/.test(before) && glued(at - 1)));
  const endsInside =
    /\d$/.test(needle) &&
    (/^\d/.test(after) || (/^ \d{3}(?!\d)/.test(after) && glued(at + needle.length)));
  return startsInside || endsInside;
}

/** Pierwsze wystąpienie "needle" od pozycji "from", które nie przecina liczby. -1, gdy brak. */
function indexOfWhole(
  text: string,
  needle: string,
  from: number,
  glued: (space: number) => boolean,
): number {
  let at = text.indexOf(needle, from);
  while (at !== -1 && cutsNumber(text, at, needle, glued)) at = text.indexOf(needle, at + 1);
  return at;
}

/**
 * Szuka wszystkich miejsc, w których cytat stoi w tekście strony. Pusta lista: cytatu nie ma.
 * Model czasem skraca cytat wielokropkiem ("A1 ... 18 400,00 zł"): wtedy każda część musi
 * stać na stronie, w tej samej kolejności i blisko poprzedniej.
 * Pozycje odnoszą się do tekstu po normalizacji NFKC (patrz textAround i clausesAt).
 */
export function findQuotes(pageText: string, quote: string): QuoteMatch[] {
  const page = pageText.normalize('NFKC');
  const { words, at } = wordsOf(page);
  // Czy dwa sąsiednie słowa dzieli na stronie tylko odstęp albo znak grupy cyfr (jedna liczba).
  const glued = (space: number) => /^(?:\s+|[.,])$/.test(page.slice(at[space], at[space + 1]));
  const parts = quote
    .normalize('NFKC')
    .split(/\.{3,}|…/)
    .map((part) => wordsOf(part).words.trim())
    .filter(Boolean);
  const matches: QuoteMatch[] = [];
  if (parts.length === 0) return matches;

  // Pierwsza część może stać na stronie kilka razy; próbujemy od każdego jej wystąpienia.
  for (
    let start = indexOfWhole(words, parts[0], 0, glued);
    start !== -1;
    start = indexOfWhole(words, parts[0], start + 1, glued)
  ) {
    let end = start + parts[0].length;
    const spans = [{ start: at[start], end: at[end - 1] + 1 }];
    const complete = parts.slice(1).every((part) => {
      const next = indexOfWhole(words, part, end, glued);
      if (next === -1 || next - end > MAX_QUOTE_GAP) return false;
      end = next + part.length;
      spans.push({ start: at[next], end: at[end - 1] + 1 });
      return true;
    });
    if (complete) matches.push({ start: at[start], end: at[end - 1] + 1, parts: spans });
  }
  return matches;
}

/** Pierwsze miejsce cytatu na stronie albo null, gdy cytatu na stronie nie ma. */
export function findQuote(pageText: string, quote: string): QuoteMatch | null {
  return findQuotes(pageText, quote)[0] ?? null;
}

/** Cytat razem z najbliższym otoczeniem na stronie (waluta często stoi tuż obok liczby). */
export function textAround(pageText: string, match: QuoteMatch, margin = QUOTE_MARGIN): string {
  return pageText.normalize('NFKC').slice(Math.max(0, match.start - margin), match.end + margin);
}

/** Czy dwa cytaty mówią to samo tymi samymi słowami (jeden zawiera się w drugim). */
export function sameWording(first: string, second: string): boolean {
  const a = wordsOf(first.normalize('NFKC')).words;
  const b = wordsOf(second.normalize('NFKC')).words;
  return a.includes(b) || b.includes(a);
}

/** Słowo stojące na stronie tuż przed cytatem i tuż po nim (małymi literami, może być puste). */
export function wordsBeside(
  pageText: string,
  match: QuoteMatch,
): { before: string; after: string } {
  const text = pageText.normalize('NFKC').toLowerCase();
  const before = /([\p{L}\p{N}]+)[^\p{L}\p{N}]*$/u.exec(text.slice(0, match.start));
  const after = /^[^\p{L}\p{N}]*([\p{L}\p{N}]+)/u.exec(text.slice(match.end));
  return { before: before?.[1] ?? '', after: after?.[1] ?? '' };
}

/**
 * Granice części zdania: średnik, nawias, przecinek ze spacją, kropka przed wielką literą
 * oraz początek nowego akapitu, punktu albo wiersza tabeli. Koniec wiersza w środku zdania
 * (następny wiersz zaczyna się małą literą albo liczbą) granicą nie jest.
 */
const CLAUSE_BREAK = /[;()]|,\s|\.\s+(?=\p{Lu})|\n(?=[\p{Lu}[#=§„"]|\d+\.\s)/gu;

/** Dzieli tekst strony na części zdania i podaje położenie każdej z nich. */
export function clausesOf(pageText: string): Array<QuoteMatch & { text: string }> {
  const text = pageText.normalize('NFKC');
  const clauses: Array<QuoteMatch & { text: string }> = [];
  let start = 0;
  const cuts = [...text.matchAll(CLAUSE_BREAK)].map((cut) => cut.index + cut[0].length);
  for (const end of [...cuts, text.length]) {
    if (end > start) clauses.push({ start, end, text: text.slice(start, end) });
    start = end;
  }
  return clauses;
}

/**
 * Zwraca części zdania, na które nachodzi cytat. Służy do sprawdzenia, czy dwie informacje
 * stoją w dokumencie przy sobie: w zdaniu "5 000 zł do 30 czerwca, a od 1 lipca 5 400 zł"
 * data 30 czerwca należy do pierwszej kwoty, a nie do drugiej.
 */
export function clausesAt(pageText: string, match: QuoteMatch): string[] {
  return clausesOf(pageText)
    .filter((clause) => clause.end > match.start && clause.start < match.end)
    .map((clause) => clause.text);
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
 * Waluty stojące bezpośrednio przy liczbie "value": zaraz za nią ("250 USD", "4,2 mln zł")
 * albo, gdy za nią waluty nie ma, zaraz przed nią ("USD 250", "$250").
 * W zapisie "Serwer 250 USD, licencje 1 900 EUR" liczba 250 ma walutę USD, a nie EUR.
 */
export function currenciesBeside(text: string, value: number): Set<string> {
  const flat = flatten(text);
  const found = new Set<string>();
  for (const span of numberSpans(flat)) {
    if (!span.values.some((candidate) => Math.abs(candidate - value) < 0.005)) continue;
    const after = /^ ?(?:(?:tys|mln|mld|thousand|million|billion)\.? ?)?(\S+)/i.exec(
      flat.slice(span.end, span.end + 24),
    );
    const before = /(\S+) ?$/.exec(flat.slice(Math.max(0, span.start - 8), span.start));
    const beside = currenciesIn(after?.[1] ?? '');
    for (const code of beside.size > 0 ? beside : currenciesIn(before?.[1] ?? '')) found.add(code);
  }
  return found;
}

/**
 * Czy waluta podana przez model zgadza się z dokumentem dla liczby "value".
 * Najpierw rozstrzyga waluta stojąca bezpośrednio przy liczbie (w cytacie albo tuż za nim).
 * Gdy takiej nie ma, patrzymy coraz szerzej: cytat, jego otoczenie, strona, cały dokument
 * (np. nagłówek "kwoty w PLN"). Rozstrzyga pierwszy zakres, w którym pada jakakolwiek waluta,
 * i musi tam być jedyna: gdy jest ich kilka, nie wiadomo, której dotyczy liczba.
 */
export function currencyAgrees(currency: string, value: number, scopes: string[]): boolean {
  const matches = (code: string) => code === currency || (code === '$' && DOLLARS.has(currency));
  for (const scope of scopes.slice(0, 2)) {
    const beside = [...currenciesBeside(scope, value)];
    if (beside.length > 0) return beside.some(matches);
  }
  for (const scope of scopes) {
    const found = [...currenciesIn(scope)];
    if (found.length > 0) return found.every(matches);
  }
  return false;
}

// ── Znaczenie opisu ──────────────────────────────────────────────────────────

/** Słowa mówiące, na jakiej podstawie podano kwotę: netto czy brutto, za miesiąc czy za rok. */
const BASIS_WORDS: Array<[string, RegExp]> = [
  ['netto', /(?<!\p{L})(?:netto|net)(?!\p{L})/iu],
  ['brutto', /(?<!\p{L})(?:brutto|gross)(?!\p{L})/iu],
  ['za miesiąc', /(?<!\p{L})(?:miesięczn\p{L}*|monthly|per month)(?!\p{L})/iu],
  ['za rok', /(?<!\p{L})(?:roczn\p{L}*|yearly|annual\p{L}*|per year)(?!\p{L})/iu],
];

/** Która podstawa wyklucza którą: netto i brutto, miesiąc i rok. */
const OPPOSITE: Record<string, string> = {
  netto: 'brutto',
  brutto: 'netto',
  'za miesiąc': 'za rok',
  'za rok': 'za miesiąc',
};

/** Podstawy kwoty nazwane w tekście, np. {"netto", "za miesiąc"}. */
export function basisOf(text: string): Set<string> {
  const flat = flatten(text);
  return new Set(BASIS_WORDS.filter(([, pattern]) => pattern.test(flat)).map(([name]) => name));
}

/**
 * Szuka podstawy, w której dwa teksty sobie przeczą: jeden mówi tylko "netto", a drugi tylko
 * "brutto" (albo miesiąc i rok). Zwraca parę [podstawa pierwszego, podstawa drugiego] albo null.
 */
export function basisClash(first: string, second: string): [string, string] | null {
  const a = basisOf(first);
  const b = basisOf(second);
  for (const name of a) {
    const other = OPPOSITE[name];
    if (b.has(other) && !a.has(other) && !b.has(name)) return [name, other];
  }
  return null;
}
