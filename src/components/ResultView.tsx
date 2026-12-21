import { useEffect, useRef, useState } from 'react';
import type { Analysis } from '../../shared/schema';
import { downloadJson, formatAmount, formatDate, formatSource, toJsonText } from '../lib/format';
import { DISCREPANCY_LABELS, DiscrepancySection, ImportantIssues } from './Discrepancies';

interface Props {
  analysis: Analysis;
  onReset: () => void;
  /** Ponowna analiza tego samego pliku albo null, gdy pliku już nie ma (wynik z historii). */
  onRetry: (() => void) | null;
}

/** Znacznik przy wartości, której kod nie odnalazł na wskazanej stronie dokumentu. */
function Unverified() {
  return <span className="badge warn">Niepotwierdzone</span>;
}

/** Uwaga pod opisem pozycji, gdy opis wymienia coś, czego dokument nie podaje w tym miejscu. */
function ContextIssue({ issue }: { issue: string | null }) {
  if (!issue) return null;
  return (
    <span className="issue">
      <strong>Opis do sprawdzenia.</strong> {issue}
    </span>
  );
}

/**
 * Widok wyniku (F-05): dane dokumentu, ostrzeżenia, podsumowanie, tabele, podgląd JSON
 * i pobranie pliku. Wszystko jest wypisywane jako zwykły tekst. React sam zabezpiecza
 * znaki specjalne, więc treść z PDF nie może wstrzyknąć kodu HTML na stronę.
 */
export function ResultView({ analysis, onReset, onRetry }: Props) {
  const { document: doc, findings, meta } = analysis;
  const heading = useRef<HTMLHeadingElement>(null);
  const jsonBox = useRef<HTMLPreElement>(null);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  // Czy lista rozbieżności jest rozwinięta w całości (domyślnie widać pierwsze pozycje).
  const [showAll, setShowAll] = useState(false);
  // Wynik jest niepełny (nieodczytane strony, awaria OCR albo urwana odpowiedź modelu):
  // wtedy pod ostrzeżeniami jest przycisk ponowienia analizy.
  const incomplete =
    meta.pagesOcrFailed.length > 0 ||
    meta.pagesUnreadable.length > 0 ||
    findings.some((finding) => finding.type === 'dates_missing');
  const json = toJsonText(analysis);
  const warnings = findings.filter((finding) => finding.severity === 'warning');
  const notes = findings.filter((finding) => finding.severity === 'info');
  const important = analysis.discrepancies.filter((item) => item.severity === 'high');

  /** Odnośniki z wiersza tabeli do rozbieżności, które dotyczą tej kwoty albo daty. */
  const linksFor = (id: string) =>
    analysis.discrepancies
      .filter((item) => id !== '' && item.related.includes(id))
      .map((item) => (
        <a key={item.id} className="issue" href={`#${item.id}`} onClick={() => setShowAll(true)}>
          {DISCREPANCY_LABELS[item.kind]}: zobacz rozbieżność
        </a>
      ));

  // Po pokazaniu wyniku przenosimy fokus na nagłówek: użytkownik klawiatury
  // i czytnika ekranu od razu wie, że analiza się zakończyła.
  useEffect(() => {
    heading.current?.focus();
  }, [analysis]);

  /**
   * Kopiuje JSON do schowka i na chwilę pokazuje potwierdzenie.
   * Przeglądarka może odmówić dostępu do schowka: wtedy zaznaczamy cały podgląd,
   * żeby wystarczyło wcisnąć Ctrl+C, i mówimy o tym użytkownikowi.
   */
  async function copyJson() {
    try {
      await navigator.clipboard.writeText(json);
      setCopyState('copied');
      setTimeout(() => setCopyState('idle'), 2000);
    } catch {
      if (jsonBox.current) window.getSelection()?.selectAllChildren(jsonBox.current);
      setCopyState('failed');
    }
  }

  return (
    <article className="result">
      <section className="card" aria-labelledby="result-title">
        <p className="muted small file-name">{doc.fileName}</p>
        <h1 id="result-title" ref={heading} tabIndex={-1}>
          {doc.title ?? 'Dokument bez tytułu'}
        </h1>
        <dl className="facts">
          <div>
            <dt>Typ</dt>
            <dd>{doc.type}</dd>
          </div>
          <div>
            <dt>Data dokumentu</dt>
            <dd>{doc.date ? formatDate(doc.date) : 'brak w dokumencie'}</dd>
          </div>
          <div>
            <dt>Strony</dt>
            <dd>{doc.pages}</dd>
          </div>
          <div>
            <dt>Język</dt>
            <dd>{doc.language}</dd>
          </div>
        </dl>
        <div className="actions">
          <button type="button" className="button primary" onClick={() => downloadJson(analysis)}>
            Pobierz JSON
          </button>
          <button type="button" className="button ghost" onClick={onReset}>
            Nowa analiza
          </button>
        </div>
      </section>

      {warnings.length > 0 && (
        <section className="card" aria-labelledby="warnings-title">
          <h2 id="warnings-title">Ostrzeżenia</h2>
          <ul className="findings">
            {warnings.map((finding) => (
              <li key={finding.type + finding.description} className="finding warn">
                <strong>Uwaga: {finding.title}.</strong> {finding.description}
              </li>
            ))}
          </ul>
          {incomplete && onRetry && (
            <div className="actions">
              <button type="button" className="button primary" onClick={onRetry}>
                Ponów analizę tego pliku
              </button>
            </div>
          )}
        </section>
      )}

      <ImportantIssues items={important} onOpen={() => setShowAll(true)} />

      <section className="card" aria-labelledby="summary-title">
        <h2 id="summary-title">Podsumowanie</h2>
        <p>{analysis.summary}</p>
        <h3>Kluczowe punkty</h3>
        <ul>
          {analysis.keyPoints.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
      </section>

      <DiscrepancySection
        analysis={analysis}
        showAll={showAll}
        onShowAll={() => setShowAll(true)}
      />

      <section className="card" aria-labelledby="amounts-title">
        <h2 id="amounts-title">Kwoty</h2>
        <p className="muted small">
          Wartość, walutę i stronę aplikacja sprawdza z cytatem. Opis („Czego dotyczy”) pisze model
          AI.
        </p>
        {analysis.amounts.length === 0 ? (
          <p className="muted">W dokumencie nie znaleziono kwot.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">Kwota</th>
                  <th scope="col">Czego dotyczy</th>
                  <th scope="col">Źródło</th>
                </tr>
              </thead>
              <tbody>
                {analysis.amounts.map((amount, index) => (
                  <tr
                    key={`${amount.value}-${amount.currency}-${index}`}
                    id={amount.id || undefined}
                  >
                    <td className="nowrap">
                      {formatAmount(amount.value, amount.currency)}
                      {!amount.verified && <Unverified />}
                    </td>
                    <td>
                      {amount.context}
                      {amount.quote && <span className="quote">„{amount.quote}”</span>}
                      <ContextIssue issue={amount.contextIssue} />
                      {linksFor(amount.id)}
                    </td>
                    <td className="nowrap muted">
                      {formatSource(amount.sourcePage, amount.sourceType)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card" aria-labelledby="dates-title">
        <h2 id="dates-title">Daty</h2>
        {analysis.dates.length === 0 ? (
          <p className="muted">W dokumencie nie znaleziono dat.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">Data</th>
                  <th scope="col">Czego dotyczy</th>
                  <th scope="col">Źródło</th>
                </tr>
              </thead>
              <tbody>
                {analysis.dates.map((date, index) => (
                  <tr key={`${date.date}-${index}`} id={date.id || undefined}>
                    <td className="nowrap">
                      {formatDate(date.date)}
                      {!date.verified && <Unverified />}
                    </td>
                    <td>
                      {date.context}
                      {date.quote && <span className="quote">„{date.quote}”</span>}
                      <ContextIssue issue={date.contextIssue} />
                      {linksFor(date.id)}
                    </td>
                    <td className="nowrap muted">
                      {formatSource(date.sourcePage, date.sourceType)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card" aria-labelledby="entities-title">
        <h2 id="entities-title">Podmioty i słowa kluczowe</h2>
        <h3>Organizacje</h3>
        <TagList items={analysis.entities.organizations} empty="Brak organizacji w dokumencie." />
        <h3>Osoby</h3>
        <TagList items={analysis.entities.people} empty="Brak osób w dokumencie." />
        <h3>Słowa kluczowe</h3>
        <TagList items={analysis.keywords} empty="Brak słów kluczowych." />
      </section>

      {notes.length > 0 && (
        <section className="card" aria-labelledby="notes-title">
          <h2 id="notes-title">Informacje o analizie</h2>
          <ul className="findings">
            {notes.map((finding) => (
              <li key={finding.type + finding.description} className="finding">
                <strong>{finding.title}.</strong> {finding.description}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card" aria-labelledby="json-title">
        <div className="section-head">
          <h2 id="json-title">Podgląd JSON</h2>
          <button type="button" className="button ghost" onClick={() => void copyJson()}>
            {copyState === 'copied' ? 'Skopiowano' : 'Kopiuj'}
          </button>
        </div>
        {copyState === 'failed' && (
          <p className="small" role="status">
            Przeglądarka nie pozwoliła skopiować automatycznie. Podgląd został zaznaczony: wciśnij
            Ctrl+C (na Macu ⌘+C) albo użyj przycisku „Pobierz JSON”.
          </p>
        )}
        {/* tabIndex pozwala przewijać podgląd strzałkami na klawiaturze */}
        <pre className="json" ref={jsonBox} tabIndex={0} aria-label="Wynik analizy w formacie JSON">
          {json}
        </pre>
        <p className="muted small">
          Model: {analysis.meta.model} · czas analizy:{' '}
          {(analysis.meta.durationMs / 1000).toFixed(1).replace('.', ',')} s
        </p>
      </section>
    </article>
  );
}

/** Lista krótkich etykiet (osoby, organizacje, słowa kluczowe) albo tekst, gdy jest pusta. */
function TagList({ items, empty }: { items: string[]; empty: string }) {
  if (items.length === 0) return <p className="muted">{empty}</p>;
  return (
    <ul className="tags">
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
}
