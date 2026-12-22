import type { Analysis } from '../../shared/schema';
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
  return [...facts, ...sources];
}

/**
 * Miejsca powiązane ze wskazanym. Dla kwoty lub daty: źródła rozbieżności i powiązań, które
 * wymieniają ją na liście "related" (stąd przejście działa w obie strony: z zapisu na s. 5
 * do zapisu na s. 56 i z powrotem). Dla źródła pozycji: pozostałe źródła tej samej pozycji.
 */
export function relatedSpots(analysis: Analysis, spots: Spot[], key: string): Spot[] {
  const spot = spots.find((entry) => entry.key === key);
  if (!spot) return [];
  const owners =
    spot.tone === 'fact'
      ? entriesOf(analysis)
          .filter((item) => item.related.includes(key))
          .map((item) => item.id)
      : [spot.owner];
  return spots.filter(
    (entry) => entry.key !== key && entry.tone !== 'fact' && owners.includes(entry.owner),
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
      const found = locateQuote(layout, spot.quote);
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
  | { kind: 'spot'; key: string }
  | { kind: 'issue'; id: string }
  | { kind: 'page'; page: number; note: string; origin: string }
  | { kind: 'text'; text: string; origin: string };
