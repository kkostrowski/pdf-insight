import type { Analysis, Discrepancy } from '../../shared/schema';
import { formatAmount, formatDate } from '../lib/format';

/** Polskie nazwy rodzajów rozbieżności. */
export const DISCREPANCY_LABELS: Record<Discrepancy['kind'], string> = {
  conflict: 'Sprzeczność',
  deadline: 'Niezgodny termin',
  amendment: 'Zmiana warunków',
  approximation: 'Przybliżenie',
  reading_error: 'Możliwy błąd odczytu',
};

/** Tyle rozbieżności widać od razu; resztę odsłania przycisk. W pliku JSON są zawsze wszystkie. */
const VISIBLE_AT_FIRST = 8;

/** Tyle najważniejszych pozycji mieści skrót nad podsumowaniem. */
const VISIBLE_ON_TOP = 5;

/** Lista miejsc w dokumencie: numer strony i dosłowny cytat. */
function Sources({ sources }: { sources: Discrepancy['sources'] }) {
  return (
    <ul className="sources">
      {sources.map((source) => (
        <li key={`${source.page}-${source.quote}`}>
          <span className="muted small">s. {source.page}: </span>
          <span className="quote inline">„{source.quote}”</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Skrót nad podsumowaniem: tylko najważniejsze pozycje (sprzeczności i niezgodne terminy),
 * każda z oboma cytatami i odnośnikiem do pełnego opisu niżej.
 */
export function ImportantIssues({ items, onOpen }: { items: Discrepancy[]; onOpen: () => void }) {
  if (items.length === 0) return null;
  return (
    <section className="card" aria-labelledby="issues-title">
      <h2 id="issues-title">Do sprawdzenia w dokumencie ({items.length})</h2>
      <p className="muted small">
        Miejsca, w których dokument może przeczyć sam sobie. Wskazał je model AI albo wyliczenie
        terminu. Aplikacja nie rozstrzyga, który zapis obowiązuje.
      </p>
      <ul className="findings">
        {items.slice(0, VISIBLE_ON_TOP).map((item) => (
          <li key={item.id} className="finding high">
            <strong>
              <span aria-hidden="true">⚠ </span>
              {DISCREPANCY_LABELS[item.kind]}
              {item.subject ? `: ${item.subject}` : ''}
            </strong>
            <Sources sources={item.sources} />
            <a className="small" href={`#${item.id}`} onClick={onOpen}>
              Szczegóły
            </a>
          </li>
        ))}
      </ul>
      {items.length > VISIBLE_ON_TOP && (
        <p className="small note">
          <a href="#discrepancies-title" onClick={onOpen}>
            Pozostałe pozycje ({items.length - VISIBLE_ON_TOP}) są na liście rozbieżności niżej.
          </a>
        </p>
      )}
    </section>
  );
}

/** Opis zakresu kontroli: co sprawdzono i czego pusta lista nie oznacza. */
function scopeNote(check: Analysis['meta']['consistencyCheck']): string {
  if (!check) return '';
  if (check.status === 'timeout' || check.status === 'skipped') {
    return 'Tej kontroli nie udało się wykonać, więc lista jest pusta. Nie oznacza to, że dokument jest spójny. Ponowna analiza zwykle ją uzupełnia. ';
  }
  const skipped = check.pairsIncomplete
    ? `Pary pominięte, bo model nie podał obu cytatów: ${check.pairsIncomplete}. `
    : '';
  const counts = `Porównane pary zapisów: ${check.pairsCompared}. ${skipped}Przeliczone terminy: ${check.deadlinesCompared}. `;
  return check.status === 'partial'
    ? `Kontrola była częściowa (szczegóły w informacjach o analizie). ${counts}`
    : counts;
}

interface SectionProps {
  analysis: Analysis;
  showAll: boolean;
  onShowAll: () => void;
}

/**
 * Sekcja "Rozbieżności w treści": zakres kontroli, lista pozycji z cytatami, wyliczeniem
 * terminu i powiązanymi kwotami lub datami. Widać ją także przy pustej liście, żeby było
 * jasne, czy kontrola się odbyła.
 */
export function DiscrepancySection({ analysis, showAll, onShowAll }: SectionProps) {
  const { discrepancies, meta } = analysis;
  if (discrepancies.length === 0 && !meta.consistencyCheck) return null;
  const visible = showAll ? discrepancies : discrepancies.slice(0, VISIBLE_AT_FIRST);

  /** Krótka nazwa kwoty albo daty o danym identyfikatorze, np. "5 000,00 zł (s. 4)". */
  const nameOf = (id: string): string | null => {
    const amount = analysis.amounts.find((item) => item.id === id);
    if (amount) return `${formatAmount(amount.value, amount.currency)} (s. ${amount.sourcePage})`;
    const date = analysis.dates.find((item) => item.id === id);
    return date ? `${formatDate(date.date)} (s. ${date.sourcePage})` : null;
  };

  return (
    <section className="card" aria-labelledby="discrepancies-title">
      <h2 id="discrepancies-title">Rozbieżności w treści</h2>
      <p className="muted small">
        {scopeNote(meta.consistencyCheck)}
        Miejsca, w których dokument mówi o tej samej sprawie co innego albo późniejszy zapis zmienia
        wcześniejszy. Listę wskazał model AI: może być niepełna, a ocena może być błędna. Brak
        pozycji nie jest zapewnieniem, że dokument jest spójny. Każdy cytat został odnaleziony na
        podanej stronie, więc pozycję można sprawdzić w dokumencie.
      </p>
      {discrepancies.length === 0 ? (
        <p>Nie wskazano rozbieżności.</p>
      ) : (
        <ul className="findings">
          {visible.map((item) => (
            <li
              key={item.id || item.description}
              id={item.id || undefined}
              className={`finding ${item.severity}`}
            >
              <strong>{DISCREPANCY_LABELS[item.kind]}.</strong>{' '}
              {item.subject && <span className="muted">{item.subject}. </span>}
              {item.description}
              <Sources sources={item.sources} />
              {item.calculation && (
                <p className="small note">
                  <strong>Wyliczenie aplikacji (nie jest treścią dokumentu):</strong>{' '}
                  {item.calculation.basis}; z reguły wynika {formatDate(item.calculation.result)}.{' '}
                  <span className="muted">Założenia: {item.calculation.assumptions}</span>
                </p>
              )}
              {item.related.length > 0 && (
                <p className="small note">
                  Powiązane pozycje:{' '}
                  {item.related.map((id, index) => (
                    <span key={id}>
                      {index > 0 && ', '}
                      <a href={`#${id}`}>{nameOf(id) ?? id}</a>
                    </span>
                  ))}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      {discrepancies.length > visible.length && (
        <div className="actions">
          <button type="button" className="button ghost" onClick={onShowAll}>
            Pokaż pozostałe ({discrepancies.length - visible.length})
          </button>
        </div>
      )}
    </section>
  );
}
