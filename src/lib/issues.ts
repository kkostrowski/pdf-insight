import type { Analysis, Discrepancy } from '../../shared/schema';

// Podział pozycji z listy "discrepancies" na to, co widzi użytkownik. Są tylko dwa poziomy
// alarmu (potwierdzona różnica i możliwa niezgodność). Reszta to nie błędy: zmiana warunków
// (aneks) i przybliżenie są zwykłym powiązaniem zapisów, a ryzyko błędu odczytu skanu
// pokazujemy osobno, razem z ostrzeżeniami o odczycie.

/** Pewność pozycji: wartości pola "certainty" w wyniku. */
export type Certainty = NonNullable<Discrepancy['certainty']>;

/**
 * Ustala pewność rozbieżności z jej rodzaju.
 *  - confirmed: termin wyliczony przez aplikację różni się od daty w dokumencie. To jedyna
 *    różnica, którą program sam sprawdził (przy założeniach zapisanych obok wyliczenia).
 *  - possible: sprzeczność albo możliwy błąd odczytu wskazane przez model. Cytaty stoją
 *    w dokumencie, ale tego, czy mówią o tej samej sprawie, program nie umie sprawdzić.
 *  - null: zmiana warunków i przybliżenie, czyli powiązanie, nie błąd.
 */
export function certaintyOf(kind: Discrepancy['kind'], calculated: boolean): Certainty | null {
  if (kind === 'deadline') return calculated ? 'confirmed' : 'possible';
  if (kind === 'conflict' || kind === 'reading_error') return 'possible';
  return null;
}

/** Pewność pozycji także dla wyników zapisanych w historii przed dodaniem pola "certainty". */
function certaintyIn(item: Discrepancy): Certainty | null {
  return item.certainty ?? certaintyOf(item.kind, item.calculation !== null);
}

/** Pozycje wyniku rozłożone na trzy grupy pokazywane w różnych miejscach ekranu. */
export interface IssueGroups {
  /** Rozbieżności liczone w czerwonym wierszu: potwierdzone, potem możliwe. */
  alarms: Array<Discrepancy & { certainty: Certainty }>;
  /** Możliwe błędy odczytu skanu: pokazywane przy ostrzeżeniach o odczycie. */
  readingRisks: Discrepancy[];
  /** Powiązane zapisy, które nie są błędem: zmiany warunków i przybliżenia. */
  relations: Discrepancy[];
}

/** Rozkłada listę rozbieżności na alarmy, ryzyka odczytu i zwykłe powiązania. */
export function groupIssues(discrepancies: Analysis['discrepancies']): IssueGroups {
  const groups: IssueGroups = { alarms: [], readingRisks: [], relations: [] };
  for (const item of discrepancies) {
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
export const KIND_LABELS: Record<Discrepancy['kind'], string> = {
  conflict: 'Możliwa sprzeczność',
  deadline: 'Niezgodny termin',
  amendment: 'Zmiana warunków',
  approximation: 'Przybliżenie',
  reading_error: 'Możliwy błąd odczytu',
};

/** Tytuł pozycji na liście: temat podany w wyniku albo sama nazwa rodzaju. */
export function issueTitle(item: Discrepancy): string {
  return item.subject?.trim() || KIND_LABELS[item.kind];
}

/** Numery stron, na których leżą źródła pozycji, rosnąco i bez powtórzeń. */
export function issuePages(item: Discrepancy): number[] {
  return [...new Set(item.sources.map((source) => source.page))].sort((a, b) => a - b);
}
