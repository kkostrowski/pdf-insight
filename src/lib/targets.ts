import type { Analysis } from '../../shared/schema';
import { hasNumber } from './verify';
import { formatAmount, formatDate } from './format';
import { entriesOf, groupIssues, issueTitle, type Entry } from './issues';
import { locateQuote, type Box, type PageLayout } from './locate';

// Miejsca w dokumencie, które można pokazać w podglądzie obok wyniku: cytat każdej kwoty
// i daty oraz każde źródło rozbieżności albo zwykłego powiązania. Powiązania bierzemy
// wyłącznie z wyniku analizy (identyfikatory i lista "related"), nigdy z tego, że dwie
// liczby wyglądają tak samo. Źródła pozycji mają własne miejsca także wtedy, gdy lista
// "related" jest pusta (np. liczba sztuk, której nie ma wśród kwot i dat).

/** Kolor miejsca: zwykła wartość, potwierdzona różnica, możliwa niezgodność, powiązanie. */
export type Tone = 'fact' | 'confirmed' | 'possible' | 'relation';

/** Jedno wskazywalne miejsce w dokumencie. */
export interface Spot {
  /** Klucz miejsca: identyfikator kwoty lub daty ("a3") albo "r2:0" dla źródła pozycji "r2". */
  key: string;
  /** Identyfikator pozycji po lewej stronie, do której to miejsce należy ("a3", "r2", "p1"). */
  owner: string;
  page: number;
  quote: string;
  tone: Tone;
  /** Krótki opis pokazywany pod podglądem dokumentu. */
  label: string;
  occurrence?: number;
  uncertain?: boolean;
}

/** Miejsce razem z prostokątami do podświetlenia na stronie. */
export interface Mark extends Spot {
  boxes: Box[];
  /** "block": znany jest tylko blok strony ze skanu, a nie dokładne słowa. */
  precision: 'text' | 'block';
}

/** Kolor pozycji: rozbieżności albo zwykłego powiązania. */
export function toneOf(item: Entry, analysis: Analysis): Tone {
  const alarm = groupIssues(entriesOf(analysis)).alarms.find((entry) => entry.id === item.id);
  if (alarm) return alarm.certainty;
  return item.kind === 'reading_error' ? 'possible' : 'relation';
}

/** Zbiera wszystkie miejsca wyniku: cytaty kwot i dat, potem źródła rozbieżności i powiązań. */
export function buildSpots(analysis: Analysis): Spot[] {
  const facts = [
    ...analysis.amounts.map((item) => ({
      item,
      value: formatAmount(item.value, item.currency),
    })),
    ...analysis.dates.map((item) => ({ item, value: formatDate(item.date) })),
  ]
    // Pozycja bez cytatu nie ma miejsca, które dałoby się uczciwie wskazać.
    .filter(({ item }) => item.id !== '' && item.quote.trim() !== '')
    .map(({ item, value }) => ({
      key: item.id,
      owner: item.id,
      page: item.sourcePage,
      quote: item.quote,
      tone: 'fact' as const,
      label: `${value}: ${item.context}`,
    }));
  const sources = entriesOf(analysis)
    .filter((item) => item.id !== '')
    .flatMap((item) =>
      item.sources.map((source, index) => ({
        key: `${item.id}:${index}`,
        owner: item.id,
        page: source.page,
        quote: source.quote,
        tone: toneOf(item, analysis),
        label: issueTitle(item),
      })),
    );
  const refs = (analysis.references ?? []).flatMap((ref) =>
    ref.sources.map((s, i) => ({
      key: ref.id + ':' + i,
      owner: ref.id,
      page: s.page,
      quote: s.quote,
      occurrence: s.occurrence,
      tone: ref.kind === 'amount' ? ('fact' as const) : ('relation' as const),
      uncertain: s.match !== 'literal',
      label:
        ref.label +
        (s.match === 'initial'
          ? ' · inicjał, możliwa zgodność'
          : s.match === 'variant'
            ? ' · możliwa forma odmieniona'
            : s.match === 'currencyHeader'
              ? ' · waluta z nagłówka'
              : '') +
        (s.excerpt ? ' · ' + s.excerpt : ''),
    })),
  );
  return [...refs, ...facts, ...sources];
}

/**
 * Miejsca powiązane ze wskazanym. Dla kwoty lub daty: źródła rozbieżności i powiązań, które
 * wymieniają ją na liście "related" (stąd przejście działa w obie strony: z zapisu na s. 5
 * do zapisu na s. 56 i z powrotem). Dla źródła pozycji: pozostałe źródła tej samej pozycji.
 */
export function relatedSpots(analysis: Analysis, spots: Spot[], key: string): Spot[] {
  const spot = spots.find((entry) => entry.key === key);
  if (!spot) return [];
  const ref = analysis.references?.find((item) => item.id === spot.owner);
  if (ref && ref.kind !== 'amount')
    return spots.filter((s) => s.owner === spot.owner && s.key !== key);
  const owners =
    spot.tone === 'fact'
      ? entriesOf(analysis)
          .filter((item) => item.related.includes(key))
          .map((item) => item.id)
      : [spot.owner];
  // Łączymy pary przez wspólny potwierdzony fakt. Sama równość liczb nie wystarcza.
  const anchors = new Set([key]);
  for (const link of analysis.amountLinks ?? [])
    if (link.kind === 'stage' && link.ids.includes(spot.owner))
      for (const id of link.ids) anchors.add(id);
  const bridges = analysis.amounts.filter(
    (f) =>
      f.verified &&
      (anchors.has(f.id) ||
        analysis.relations.some(
          (r) =>
            r.id === spot.owner &&
            r.related.includes(f.id) &&
            r.sources.every((s) => hasNumber(s.quote, f.value)),
        )),
  );
  const linked = new Set([spot.owner]);
  for (const amount of bridges) {
    const same = analysis.relations.filter((r) =>
      r.sources.every((s) => hasNumber(s.quote, amount.value)),
    );
    const known = new Set([amount.id]);
    for (const pair of same.filter((pair) => pair.related.includes(amount.id)))
      for (const id of pair.related) {
        if (
          analysis.amounts.some(
            (f) =>
              f.id === id &&
              f.verified &&
              f.value === amount.value &&
              f.currency === amount.currency,
          )
        )
          known.add(id);
      }
    for (const id of known) linked.add(id);
    for (const pair of same) if (pair.related.some((id) => known.has(id))) owners.push(pair.id);
  }
  const extra = new Set(
    analysis.amountLinks
      ?.filter((link) => link.ids.some((id) => linked.has(id)))
      .flatMap((link) => link.ids),
  );
  return spots.filter(
    (entry) =>
      entry.key !== key &&
      ((entry.tone !== 'fact' && owners.includes(entry.owner)) || extra.has(entry.owner)),
  );
}

/** Rozbieżności i powiązania, które dotyczą kwoty albo daty o podanym identyfikatorze. */
export function issuesOf(analysis: Analysis, factId: string): Entry[] {
  if (factId === '') return [];
  return entriesOf(analysis).filter((item) => item.related.includes(factId));
}

/**
 * Wylicza podświetlenia dla jednej strony: każde miejsce z tej strony, które da się
 * odnaleźć w jej tekście albo w blokach OCR. Miejsca nieodnalezione nie dostają prostokąta.
 */
export function marksOnPage(spots: Spot[], layouts: PageLayout[], page: number): Mark[] {
  const layout = layouts.find((entry) => entry.page === page);
  return spots
    .filter((spot) => spot.page === page)
    .flatMap((spot) => {
      const found = locateQuote(layout, spot.quote, spot.occurrence);
      return found ? [{ ...spot, ...found }] : [];
    });
}

/**
 * Co pokazuje podgląd dokumentu:
 *  - mode "page": jedna strona, opcjonalnie z aktywnym miejscem (activeKey),
 *  - mode "issue": wycinki wszystkich stron, na których leżą źródła jednej rozbieżności.
 */
export interface ReaderView {
  mode: 'page' | 'issue';
  comparison?: { title: string; keys: string[] };
  page: number;
  activeKey: string | null;
  issueId: string | null;
  /** Zaznaczenie spoza listy miejsc: znaleziona w tekście nazwa osoby, firmy albo słowo. */
  extra: Mark | null;
  /** Tekst pod podglądem, gdy nie ma aktywnego miejsca (np. opis ostrzeżenia). */
  note: string | null;
  /** Identyfikator pozycji po lewej, która wywołała ten widok (do jej wyróżnienia). */
  origin: string | null;
  /** Zmiana tej liczby każe podglądowi przewinąć się do aktywnego miejsca. */
  aim: number;
}

/** To, co użytkownik może wskazać po lewej stronie, żeby zobaczyć to w dokumencie. */
export type Target =
  | { kind: 'group'; key: string }
  | { kind: 'spot'; key: string }
  | { kind: 'issue'; id: string }
  | { kind: 'page'; page: number; note: string; origin: string }
  | { kind: 'text'; text: string; origin: string };
