import type { Analysis, Discrepancy } from '../../shared/schema';

// Podział pozycji wyniku (rozbieżności i zwykłych powiązań) na to, co widzi użytkownik. Są tylko dwa poziomy
// alarmu (potwierdzona różnica i możliwa niezgodność). Reszta to nie błędy: zmiana warunków
// (aneks) i przybliżenie są zwykłym powiązaniem zapisów, a ryzyko błędu odczytu skanu
// pokazujemy osobno, razem z ostrzeżeniami o odczycie.

/**
 * Pozycja pokazywana na ekranie: rozbieżność z wyniku albo zwykłe powiązanie ("same")
 * zapisane w tej samej postaci, żeby lista, podgląd dokumentu i odsyłacze działały jednym kodem.
 */
export type Entry = Omit<Discrepancy, 'kind'> & { kind: Discrepancy['kind'] | 'same' };

/** Opis zwykłego powiązania. Mówi tylko to, co aplikacja sprawdziła. */
const SAME_NOTE =
  'Dokument podaje ten zapis w dwóch miejscach. Oba cytaty odnaleziono, a wartość w obu jest ta sama. To, że chodzi o tę samą sprawę, ocenił model AI.';

/**
 * Wszystkie pozycje wyniku, które mają źródła w dokumencie: rozbieżności, a po nich zwykłe
 * powiązania z pola "relations". Powiązania nie mają pewności ani wagi alarmu, więc nigdy
 * nie trafiają do licznika rozbieżności.
 */
export function entriesOf(analysis: Analysis): Entry[] {
  return [
    ...analysis.discrepancies,
    ...analysis.relations.map((item) => ({
      id: item.id,
      kind: 'same' as const,
      severity: 'info' as const,
      status: 'information' as const,
      certainty: null,
      subject: item.subject,
      description: SAME_NOTE,
      sources: item.sources,
      related: item.related,
      calculation: null,
    })),
  ];
}

/** Pewność pozycji: wartości pola "certainty" w wyniku. */
export type Certainty = NonNullable<Discrepancy['certainty']>;

/**
 * Ustala pewność rozbieżności z jej rodzaju.
 *  - confirmed: termin wyliczony przez aplikację różni się od daty w dokumencie. To jedyna
 *    różnica, którą program sam sprawdził (przy założeniach zapisanych obok wyliczenia).
 *  - possible: sprzeczność albo możliwy błąd odczytu wskazane przez model. Cytaty stoją
 *    w dokumencie, ale tego, czy mówią o tej samej sprawie, program nie umie sprawdzić.
 *  - null: zmiana warunków, przybliżenie i ten sam zapis w dwóch miejscach, czyli powiązanie,
 *    nie błąd.
 */
export function certaintyOf(kind: Entry['kind'], calculated: boolean): Certainty | null {
  if (kind === 'deadline') return calculated ? 'confirmed' : 'possible';
  if (kind === 'conflict' || kind === 'reading_error') return 'possible';
  return null;
}

/** Pewność pozycji także dla wyników zapisanych w historii przed dodaniem pola "certainty". */
function certaintyIn(item: Entry): Certainty | null {
  return item.certainty ?? certaintyOf(item.kind, item.calculation !== null);
}

/** Pozycje wyniku rozłożone na trzy grupy pokazywane w różnych miejscach ekranu. */
export interface IssueGroups {
  /** Rozbieżności liczone w czerwonym wierszu: potwierdzone, potem możliwe. */
  alarms: Array<Entry & { certainty: Certainty }>;
  /** Możliwe błędy odczytu skanu: pokazywane przy ostrzeżeniach o odczycie. */
  readingRisks: Entry[];
  /** Powiązane zapisy, które nie są błędem: zmiany warunków, przybliżenia i te same zapisy. */
  relations: Entry[];
}

/** Rozkłada listę pozycji na alarmy, ryzyka odczytu i zwykłe powiązania. */
export function groupIssues(entries: Entry[]): IssueGroups {
  const groups: IssueGroups = { alarms: [], readingRisks: [], relations: [] };
  for (const item of entries) {
    const certainty = certaintyIn(item);
    if (item.kind === 'reading_error') groups.readingRisks.push(item);
    else if (certainty === null) groups.relations.push(item);
    else groups.alarms.push({ ...item, certainty });
  }
  // Potwierdzone na górze; w ramach grupy zostaje kolejność z wyniku.
  groups.alarms.sort(
    (a, b) => Number(b.certainty === 'confirmed') - Number(a.certainty === 'confirmed'),
  );
  return groups;
}

/** Polskie nazwy rodzajów pozycji. */
export const KIND_LABELS: Record<Entry['kind'], string> = {
  conflict: 'Możliwa sprzeczność',
  deadline: 'Niezgodny termin',
  amendment: 'Zmiana warunków',
  approximation: 'Przybliżenie',
  reading_error: 'Możliwy błąd odczytu',
  same: 'Ten sam zapis',
};

/** Tytuł pozycji na liście: temat podany w wyniku albo sama nazwa rodzaju. */
export function issueTitle(item: Entry): string {
  return item.subject?.trim() || KIND_LABELS[item.kind];
}

/** Numery stron, na których leżą źródła pozycji, rosnąco i bez powtórzeń. */
export function issuePages(item: Entry): number[] {
  return [...new Set(item.sources.map((source) => source.page))].sort((a, b) => a - b);
}
