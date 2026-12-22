import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Analysis } from '../../shared/schema';
import {
  downloadJson,
  formatAmount,
  formatDate,
  formatSource,
  plural,
  toJsonText,
} from '../lib/format';
import {
  entriesOf,
  groupIssues,
  issuePages,
  issueTitle,
  KIND_LABELS,
  type Entry,
} from '../lib/issues';
import { checkScopeNote, pageRanges, readingScope } from '../lib/scope';
import { issuesOf, toneOf, type Target, type Tone } from '../lib/targets';

/** Połączenie lewego panelu z podglądem dokumentu: co jest wskazane i jak wskazać coś innego. */
export interface SourceLink {
  /** Czy obok jest podgląd dokumentu. Bez niego (wynik z historii) pozycje nie są przyciskami. */
  linked: boolean;
  /** Identyfikator pozycji, której źródło jest teraz pokazane w dokumencie. */
  current: string | null;
  /** Najechanie kursorem albo fokus klawiatury: pokaż źródło na chwilę. */
  onPreview: (target: Target) => void;
  /** Kursor odjechał, zanim podgląd zdążył się pokazać. */
  onLeave: () => void;
  /** Kliknięcie: pokaż źródło i zatrzymaj podgląd. */
  onPin: (target: Target) => void;
}

interface Props {
  analysis: Analysis;
  link: SourceLink;
  /** Ponowna analiza tego samego pliku albo null, gdy pliku już nie ma (wynik z historii). */
  onRetry: (() => void) | null;
  /** Na telefonie: przełącz widok z wyników na dokument. */
  onShowDocument: () => void;
}

/** Sekcje wyniku w kolejności na ekranie; z nich powstaje pasek zakładek. */
const SECTIONS = [
  { id: 'overview', label: 'Przegląd' },
  { id: 'warnings', label: 'Ostrzeżenia' },
  { id: 'summary', label: 'Podsumowanie' },
  { id: 'amounts', label: 'Kwoty' },
  { id: 'dates', label: 'Daty' },
  { id: 'entities', label: 'Podmioty' },
  { id: 'json', label: 'JSON' },
] as const;

/** Opis pewności pozycji słowami, żeby kolor nie był jedyną informacją. */
/** Zapisuje milisekundy jako sekundy z jednym miejscem po przecinku, np. "7,4 s". */
function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1).replace('.', ',')} s`;
}

/** Polskie nazwy pytań do modelu, pokazywane przy pomiarze czasu. */
const QUESTION_LABELS: Record<string, string> = {
  description: 'opis',
  numbers: 'kwoty i daty',
  amounts: 'kwoty',
  dates: 'daty',
  checks: 'spójność',
  deadlines: 'terminy',
  language: 'poprawka języka',
  overview: 'podsumowanie całości',
};

const TONE_NOTES: Record<Tone, string> = {
  confirmed: 'Różnica wyliczona przez aplikację',
  possible: 'Możliwa niezgodność wskazana przez model AI',
  relation: 'Powiązanie zapisów, nie błąd',
  fact: '',
};

/**
 * Pozycja wyniku, która umie pokazać swoje źródło w dokumencie. Gdy obok jest podgląd,
 * jest przyciskiem: najechanie lub fokus pokazują źródło, kliknięcie je zatrzymuje.
 * Bez podglądu to zwykły blok tekstu.
 */
function Row({
  id,
  target,
  className,
  link,
  children,
}: {
  id: string;
  target: Target;
  className: string;
  link: SourceLink;
  children: ReactNode;
}) {
  if (!link.linked) return <div className={className}>{children}</div>;
  return (
    <button
      type="button"
      id={`row-${id}`}
      className={link.current === id ? `${className} is-current` : className}
      onMouseEnter={() => link.onPreview(target)}
      onMouseLeave={link.onLeave}
      onFocus={(event) => {
        // Tylko fokus z klawiatury: po kliknięciu myszą źródło i tak jest już zatrzymane.
        if (event.currentTarget.matches(':focus-visible')) link.onPreview(target);
      }}
      onBlur={link.onLeave}
      onClick={() => link.onPin(target)}
    >
      {children}
    </button>
  );
}

/** Jedna pozycja listy rozbieżności albo powiązań: tytuł, opis, wyliczenie i cytaty źródeł. */
function IssueItem({ item, tone, link }: { item: Entry; tone: Tone; link: SourceLink }) {
  const pages = issuePages(item);
  return (
    <li className={`tone-${tone}`}>
      <Row id={item.id} target={{ kind: 'issue', id: item.id }} className="issue" link={link}>
        <span className="body">
          <b>{issueTitle(item)}</b>
          <span className="more">
            {KIND_LABELS[item.kind]}. {item.description}
          </span>
          {item.calculation && (
            <span className="more">
              Wyliczenie aplikacji: {formatDate(item.calculation.result)}.{' '}
              {item.calculation.basis.replace(/\.$/, '')}. Założenia: {item.calculation.assumptions}
            </span>
          )}
          <span className="more note">{TONE_NOTES[tone]}</span>
        </span>
        <small>
          s. {pageRanges(pages)}
          {link.linked ? ' ↗' : ''}
        </small>
      </Row>
      <ul
        className="sources"
        onMouseEnter={() => link.linked && link.onPreview({ kind: 'issue', id: item.id })}
        onMouseLeave={link.onLeave}
      >
        {item.sources.map((source, index) => (
          <li key={`${source.page}-${index}`}>
            s. {source.page}: <q>{source.quote}</q>
          </li>
        ))}
      </ul>
    </li>
  );
}

/** Wiersz tabeli kwot albo dat w postaci wspólnej dla obu tabel. */
interface Fact {
  id: string;
  value: string;
  context: string;
  quote: string;
  sourcePage: number;
  sourceType: Analysis['amounts'][number]['sourceType'];
  verified: boolean;
  contextIssue: string | null;
}

/**
 * Tabela kwot albo dat. Każdy wiersz prowadzi do cytatu w dokumencie. Pod opisem stoją
 * zastrzeżenia: wartość niepotwierdzona cytatem, opis do sprawdzenia, powiązane rozbieżności.
 * Wiersz bez zastrzeżeń nie dostaje znaczka "potwierdzone": kontrola dotyczy wartości
 * i strony, a nie całego opisu, który pisze model AI.
 */
function FactRows({
  facts,
  name,
  analysis,
  link,
}: {
  facts: Fact[];
  name: string;
  analysis: Analysis;
  link: SourceLink;
}) {
  return (
    <ul className="rows">
      <li className="data caption" aria-hidden="true">
        <span>{name}</span>
        <span>Znaczenie</span>
        <small>PDF</small>
      </li>
      {facts.map((fact, index) => {
        const id = fact.id || `${name}-${index}`;
        // Wiersz bez cytatu nie ma miejsca do wskazania: pokazujemy samą stronę.
        const target: Target =
          fact.id && fact.quote.trim()
            ? { kind: 'group', key: fact.id }
            : {
                kind: 'page',
                page: fact.sourcePage,
                note: `${fact.value}: aplikacja nie odnalazła cytatu, więc pokazuje całą stronę ${fact.sourcePage}.`,
                origin: id,
              };
        return (
          <li key={id}>
            <Row id={id} target={target} className="data" link={link}>
              <b>{fact.value}</b>
              <span>
                {fact.context}
                {fact.quote && <span className="quote">„{fact.quote}”</span>}
                {!fact.verified && <em>Wartość niepotwierdzona cytatem z tej strony</em>}
                {fact.contextIssue && <em>Opis do sprawdzenia: {fact.contextIssue}</em>}
                {analysis.amountLinks
                  ?.filter((l) => l.ids.includes(fact.id))
                  .map((l) => (
                    <em className="is-issue tone-relation" key={l.ids.join('-')}>
                      {l.label}
                    </em>
                  ))}
                {issuesOf(analysis, fact.id).map((issue) => (
                  <em key={issue.id} className={`is-issue tone-${toneOf(issue, analysis)}`}>
                    {KIND_LABELS[issue.kind]}: {issueTitle(issue)}
                  </em>
                ))}
              </span>
              <small title={formatSource(fact.sourcePage, fact.sourceType)}>
                s. {fact.sourcePage}
              </small>
            </Row>
          </li>
        );
      })}
    </ul>
  );
}

/** Lista nazw (osoby, organizacje, słowa). Z podglądem każda nazwa szuka się w dokumencie. */
function Chips({
  items,
  empty,
  link,
  refs = [],
}: {
  items: string[];
  empty: string;
  link: SourceLink;
  refs?: Analysis['references'];
}) {
  if (items.length === 0) return <p className="muted">{empty}</p>;
  return (
    <ul className="chips">
      {items.map((item) => {
        const ref = refs.find((r) => r.label === item);
        const id = ref?.id ?? 'name-' + item;
        return (
          <li key={item}>
            <Row
              id={id}
              target={
                ref ? { kind: 'group', key: id + ':0' } : { kind: 'text', text: item, origin: id }
              }
              className="chip"
              link={link}
            >
              {item}
              {ref && (
                <small> · s. {pageRanges([...new Set(ref.sources.map((s) => s.page))])}</small>
              )}
            </Row>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Lewa część ekranu wyniku (F-05): przegląd z pobraniem JSON, ostrzeżenia i rozbieżności,
 * podsumowanie, tabele kwot i dat, nazwy, informacje o odczycie i podgląd JSON.
 * Wszystko jest wypisywane jako zwykły tekst. React sam zabezpiecza znaki specjalne,
 * więc treść z PDF nie może wstrzyknąć kodu HTML na stronę.
 */
export function ResultPanel({ analysis, link, onRetry, onShowDocument }: Props) {
  const { document: doc, findings, meta } = analysis;
  const refs = analysis.references ?? [];
  const more = refs.filter((r) => r.kind === 'amount');
  const ids = refs.filter((r) => ['NIP', 'KRS', 'REGON'].includes(r.kind));
  const addresses = refs.filter((r) => r.kind === 'address');
  const scroller = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const jsonBox = useRef<HTMLPreElement>(null);
  const [section, setSection] = useState<string>('overview');
  const [issuesOpen, setIssuesOpen] = useState(false);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');

  const json = toJsonText(analysis);
  const scope = readingScope(analysis);
  const groups = groupIssues(entriesOf(analysis));
  const scopeNote = checkScopeNote(analysis);
  const warnings = findings.filter((finding) => finding.severity === 'warning');
  const notes = findings.filter((finding) => finding.severity === 'info');
  const alertCount = warnings.length + groups.readingRisks.length;
  const calm =
    !alertCount &&
    !groups.alarms.length &&
    !scopeNote &&
    meta.consistencyCheck?.status === 'completed';
  const confirmed = groups.alarms.filter((item) => item.certainty === 'confirmed').length;
  const check = meta.consistencyCheck;
  // Wynik jest niepełny (nieodczytane strony, kłopot z OCR albo urwana odpowiedź modelu):
  // wtedy pod ostrzeżeniami jest przycisk ponowienia analizy.
  const incomplete =
    scope.troubled.length > 0 ||
    scope.unreadable.length > 0 ||
    findings.some((finding) => finding.type === 'dates_missing');

  // Po pokazaniu wyniku przenosimy fokus na nagłówek: użytkownik klawiatury
  // i czytnika ekranu od razu wie, że analiza się zakończyła.
  useEffect(() => {
    heading.current?.focus();
  }, []);

  /** Przy przewijaniu zaznacza w pasku zakładek sekcję, która jest u góry okna. */
  function markSection() {
    const box = scroller.current;
    if (!box) return;
    const atEnd = box.scrollTop + box.clientHeight >= box.scrollHeight - 4;
    let active: string = SECTIONS[0].id;
    for (const item of SECTIONS) {
      const element = document.getElementById(`sec-${item.id}`);
      if (element && element.offsetTop - box.offsetTop <= box.scrollTop + 70) active = item.id;
    }
    setSection(atEnd ? 'json' : active);
  }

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

  /**
   * Tekst wiersza pod ostrzeżeniami, gdy nie ma rozbieżności do pokazania. Nigdy nie pisze,
   * że dokument jest spójny: mówi tylko, co zostało porównane, albo że kontroli nie było.
   */
  function calmLine(): string {
    if (!check || check.status === 'skipped') {
      return 'Rozbieżności w treści nie zostały sprawdzone.';
    }
    if (check.status === 'timeout') {
      return 'Kontrola rozbieżności nie zdążyła się zakończyć. Brak pozycji nie oznacza, że ich nie ma.';
    }
    if (check.status === 'completed' && !check.pairsCompared && !check.deadlinesCompared)
      return 'Brak zapisów do porównania.';
    const pairs = plural(check.pairsCompared, 'parze', 'parach', 'parach');
    if (check.status === 'partial') {
      return `Nie wskazano rozbieżności w ${pairs} porównanych zapisów, ale kontrola objęła tylko część dokumentu.`;
    }
    return `Nie wskazano rozbieżności w ${pairs} porównanych zapisów.`;
  }

  const amounts: Fact[] = analysis.amounts.map((item) => ({
    ...item,
    value: formatAmount(item.value, item.currency),
  }));
  const dates: Fact[] = analysis.dates.map((item) => ({ ...item, value: formatDate(item.date) }));

  return (
    <>
      <nav className="tabs" aria-label="Sekcje wyniku">
        {link.linked && (
          <button
            type="button"
            className="to-doc"
            onClick={onShowDocument}
            aria-label="Pokaż dokument PDF"
          >
            PDF ↗
          </button>
        )}
        {SECTIONS.map((item) => (
          <button
            type="button"
            key={item.id}
            aria-current={section === item.id ? 'true' : undefined}
            onClick={() =>
              document.getElementById(`sec-${item.id}`)?.scrollIntoView({ block: 'start' })
            }
          >
            {item.label}
          </button>
        ))}
      </nav>

      <div className="results" ref={scroller} onScroll={markSection}>
        <section id="sec-overview" aria-labelledby="result-title">
          <p className="kicker">
            Analiza · {plural(doc.pages, 'strona', 'strony', 'stron')} · {doc.language}
          </p>
          <h1 id="result-title" ref={heading} tabIndex={-1}>
            {doc.title ?? 'Dokument bez tytułu'}
          </h1>
          <div className="export">
            <p className="lead-line">
              {doc.type.charAt(0).toUpperCase() + doc.type.slice(1)} ·{' '}
              {doc.date ? `data dokumentu: ${formatDate(doc.date)}` : 'bez daty dokumentu'}
            </p>
            <button type="button" className="download" onClick={() => downloadJson(analysis)}>
              Pobierz JSON ↓
            </button>
          </div>
          <p className="meta">
            <span className="source-file">{doc.fileName}</span>
            <span>
              Porównano z obrazem{' '}
              <b>
                {scope.compared.length}/{scope.total}
              </b>
            </span>
            {scope.blank.length > 0 && (
              <span>
                <b>{scope.blank.length}</b> {scope.blank.length === 1 ? 'pusta' : 'pustych'}
              </span>
            )}
            {scope.fromImage.length > 0 && (
              <span>
                <b>{scope.fromImage.length}</b>{' '}
                {scope.fromImage.length === 1 ? 'odczytana ze skanu' : 'odczytanych ze skanu'}
              </span>
            )}
            {scope.textOnly.length > 0 && (
              <span>
                <b>{scope.textOnly.length}</b> tylko z tekstu pliku, bez porównania z obrazem
              </span>
            )}
            {scope.troubled.length > 0 && (
              <span>
                <b>{scope.troubled.length}</b> bez porównania (kłopot z odczytem obrazu)
              </span>
            )}
            {scope.unreadable.length > 0 && (
              <span>
                <b>{scope.unreadable.length}</b>{' '}
                {scope.unreadable.length === 1 ? 'nieodczytana' : 'nieodczytanych'}
              </span>
            )}
          </p>
        </section>

        <section
          id="sec-warnings"
          className={calm ? 'warnings quiet' : 'warnings'}
          aria-label="Ostrzeżenia i kontrola spójności"
        >
          {alertCount > 0 && (
            <details className="read-alerts" open={incomplete || undefined}>
              <summary>
                {plural(alertCount, 'ostrzeżenie', 'ostrzeżenia', 'ostrzeżeń')} przy odczycie{' '}
                <span> · szczegóły</span>
                {warnings.length > 0 && (
                  <small>
                    {warnings
                      .slice(0, 2)
                      .map((w) => w.title)
                      .join(' · ')}
                    {warnings.length > 2 ? '…' : ''}
                  </small>
                )}
              </summary>
              <ul className="technical">
                {warnings.map((finding, i) => {
                  const where = finding.pages.length > 0 ? `s. ${pageRanges(finding.pages)}` : '';
                  const id = `warn-${finding.type}-${i}`;
                  return (
                    <li key={finding.type + finding.description}>
                      {finding.pages.length > 0 ? (
                        <Row
                          id={id}
                          target={{
                            kind: 'page',
                            page: finding.pages[0],
                            note: `${finding.title}. ${finding.description}`,
                            origin: id,
                          }}
                          className="line"
                          link={link}
                        >
                          <span className="where">{where}</span>
                          <b>{finding.title}</b>
                        </Row>
                      ) : (
                        <div className="line">
                          <b>{finding.title}</b>
                        </div>
                      )}
                      <p className="more">{finding.description}</p>
                    </li>
                  );
                })}
                {groups.readingRisks.map((item) => (
                  <li key={item.id}>
                    <Row
                      id={item.id}
                      target={{ kind: 'issue', id: item.id }}
                      className="line"
                      link={link}
                    >
                      <span className="where">s. {pageRanges(issuePages(item))}</span>
                      <b>Możliwy błąd odczytu skanu: {issueTitle(item)}</b>
                    </Row>
                    <p className="more">{item.description}</p>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {incomplete && onRetry && (
            <p className="retry">
              <button type="button" className="primary" onClick={onRetry}>
                Ponów analizę tego pliku
              </button>
            </p>
          )}

          {groups.alarms.length > 0 ? (
            <>
              <button
                type="button"
                className={confirmed > 0 ? 'issues-toggle' : 'issues-toggle is-possible'}
                aria-expanded={issuesOpen}
                aria-controls="issue-list"
                onMouseEnter={() => {
                  if (!issuesOpen && link.linked)
                    link.onPreview({ kind: 'issue', id: groups.alarms[0].id });
                }}
                onMouseLeave={link.onLeave}
                onClick={() => setIssuesOpen((open) => !open)}
              >
                <span>
                  Znaleziono{' '}
                  {plural(groups.alarms.length, 'rozbieżność', 'rozbieżności', 'rozbieżności')}
                  {confirmed > 0 && confirmed < groups.alarms.length
                    ? ` (${confirmed} z wyliczenia, ${groups.alarms.length - confirmed} do sprawdzenia)`
                    : confirmed === 0
                      ? ' do sprawdzenia'
                      : ''}
                </span>
                <span className="grow" />
                <span className="arrow" aria-hidden="true">
                  ⌄
                </span>
              </button>
              <ul className="issue-list" id="issue-list" hidden={!issuesOpen}>
                <li className="tip">
                  Czerwony oznacza różnicę z wyliczenia. Pomarańczowy wskazuje możliwą niezgodność,
                  którą warto sprawdzić w PDF.
                </li>
                {groups.alarms.map((item) => (
                  <IssueItem key={item.id} item={item} tone={item.certainty} link={link} />
                ))}
              </ul>
            </>
          ) : (
            <p className="issues-toggle is-calm">{calmLine()}</p>
          )}
          {scopeNote && (
            <p className="scope-note" role="note">
              {check?.status === 'completed' &&
              check.pairsIncomplete > 0 &&
              !scope.unreadable.length
                ? `Sprawdzono ${check.pairsCompared} z ${check.pairsCompared + check.pairsIncomplete} par zapisów. W pozostałych brakowało cytatów.`
                : scopeNote}
            </p>
          )}
        </section>
        <section id="sec-summary" aria-labelledby="summary-title">
          <h2 id="summary-title">Podsumowanie</h2>
          <p className="prose" lang={doc.language}>
            {analysis.summary}
          </p>
          <h3>Najważniejsze zapisy</h3>
          <ul className="points prose">
            {analysis.keyPoints.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
        </section>

        {groups.relations.length > 0 && (
          <section aria-labelledby="relations-title">
            <h2 id="relations-title">
              Powiązane zapisy <small>({groups.relations.length})</small>
            </h2>
            <p className="tip">
              Miejsca, w których dokument sam zmienia albo doprecyzowuje wcześniejszy zapis (np.
              aneks), oraz te same zapisy podane w dwóch miejscach. To nie są błędy i nie liczą się
              do rozbieżności.
            </p>
            <ul className="issue-list relations">
              {groups.relations.map((item) => (
                <IssueItem key={item.id} item={item} tone="relation" link={link} />
              ))}
            </ul>
          </section>
        )}

        <section id="sec-amounts" aria-labelledby="amounts-title">
          <h2 id="amounts-title">
            Kwoty <small>({amounts.length})</small>
          </h2>
          <p className="tip">
            Wartość, walutę i stronę aplikacja sprawdza z cytatem z dokumentu. Opis znaczenia pisze
            model AI.
          </p>
          {analysis.referencesLimited && <p>Indeks dodatkowych wystąpień jest częściowy.</p>}
          {more.length > 0 && (
            <details className="extra">
              <summary>Dodatkowe zapisy kwot w tekście ({more.length})</summary>
              <p className="tip">
                Odczyt lokalny. Obejmuje również powtórzenia i kwoty z tabel. Nie sumuj tych
                wierszy.
              </p>
              <ul className="rows">
                {more.map((r) => (
                  <li key={r.id}>
                    <Row
                      id={r.id}
                      target={{ kind: 'group', key: r.id + ':0' }}
                      className="data"
                      link={link}
                    >
                      <b>{r.label}</b>
                      <span>
                        {r.sources[0].excerpt}
                        {r.sources[0].match === 'currencyHeader' && (
                          <em>Waluta z nagłówka strony, sprawdź kolumnę.</em>
                        )}
                      </span>
                      <small>s. {r.sources[0].page}</small>
                    </Row>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {amounts.length === 0 ? (
            <p className="muted">Model nie wskazał kwot.</p>
          ) : (
            <FactRows facts={amounts} name="Kwota" analysis={analysis} link={link} />
          )}
        </section>

        <section id="sec-dates" aria-labelledby="dates-title">
          <h2 id="dates-title">
            Daty <small>({dates.length})</small>
          </h2>
          {dates.length === 0 ? (
            <p className="muted">W dokumencie nie znaleziono dat.</p>
          ) : (
            <FactRows facts={dates} name="Data" analysis={analysis} link={link} />
          )}
        </section>

        <section id="sec-entities" aria-labelledby="entities-title">
          <h2 id="entities-title">Strony i osoby</h2>
          {link.linked && (
            <p className="tip">
              Najedź na nazwę, żeby porównać wystąpienia. Inicjał i odmieniona forma nazwiska
              wymagają sprawdzenia.
            </p>
          )}
          <h3>Organizacje</h3>
          <Chips
            items={analysis.entities.organizations}
            refs={refs.filter((r) => r.kind === 'organization')}
            empty="Brak organizacji w dokumencie."
            link={link}
          />
          <h3>Osoby</h3>
          <Chips
            refs={refs.filter((r) => r.kind === 'person')}
            items={analysis.entities.people}
            empty="Brak osób w dokumencie."
            link={link}
          />
          {ids.length > 0 && (
            <>
              <h3>Numery rejestrowe</h3>
              <p className="tip">Zapis z dokumentu. Bez sprawdzania w rejestrach.</p>
              <Chips items={ids.map((r) => r.label)} refs={ids} empty="" link={link} />
            </>
          )}
          {addresses.length > 0 && (
            <>
              <h3>Adresy</h3>
              <Chips items={addresses.map((r) => r.label)} refs={addresses} empty="" link={link} />
            </>
          )}
          <h3>Słowa kluczowe</h3>
          <Chips items={analysis.keywords} empty="Brak słów kluczowych." link={link} />
        </section>

        <section className="notes" aria-labelledby="notes-title">
          <h2 id="notes-title">Informacje o odczycie</h2>
          <details>
            <summary>Stan odczytu stron</summary>
            <p>
              Porównane z obrazem: {pageRanges(scope.compared) || 'brak'}.
              {scope.blank.length > 0 && ` Puste: ${pageRanges(scope.blank)}.`}
              {scope.fromImage.length > 0 &&
                ` Treść odczytana ze skanu: ${pageRanges(scope.fromImage)}.`}
              {scope.textOnly.length > 0 &&
                ` Tylko tekst z pliku, bez porównania z obrazem (wynik starszej wersji z limitem stron): ${pageRanges(scope.textOnly)}.`}
              {scope.troubled.length > 0 &&
                ` Tekst z pliku bez porównania, bo odczyt obrazu zawiódł albo był niepełny: ${pageRanges(scope.troubled)}.`}
              {scope.unreadable.length > 0 && ` Nieodczytane: ${pageRanges(scope.unreadable)}.`}
              {scope.complete
                ? ' Każda strona została porównana z obrazem.'
                : ' Nie każda strona została porównana z obrazem.'}
            </p>
          </details>
          {check && (
            <details>
              <summary>Zakres kontroli rozbieżności</summary>
              <p>
                Porównano {plural(check.pairsCompared, 'parę', 'pary', 'par')} zapisów i{' '}
                {plural(check.deadlinesCompared, 'termin', 'terminy', 'terminów')}.
                {check.pairsIncomplete > 0 &&
                  ` Pominięto ${plural(check.pairsIncomplete, 'parę', 'pary', 'par')} bez cytatu.`}
                {check.rejected > 0 &&
                  ` Odrzucono ${plural(check.rejected, 'pozycję', 'pozycje', 'pozycji')} z cytatem, którego nie ma w dokumencie.`}
                {check.status === 'completed' &&
                  ' Oba pytania kontrolne dostały cały odczytany tekst dokumentu z numerami stron.'}
                {check.status === 'partial' &&
                  (check.parts > 1
                    ? ` Kontrola była częściowa: tekst nie mieści się w jednym pytaniu, więc dokument sprawdzano w ${check.parts} fragmentach i zapisy z różnych fragmentów nie zostały ze sobą porównane.`
                    : ' Kontrola była częściowa: odpowiedź przyszła tylko na jedno z dwóch pytań kontrolnych.')}
                {check.status === 'timeout' && ' Model nie zdążył odpowiedzieć na część pytań.'}
                {check.status === 'skipped' && ' Kontroli nie udało się przeprowadzić.'}
              </p>
            </details>
          )}
          {notes.map((finding) => (
            <details key={finding.type + finding.description}>
              <summary>{finding.title}</summary>
              <p>{finding.description}</p>
            </details>
          ))}
          {meta.timings && (
            <details>
              <summary>Czas etapów analizy</summary>
              <p>
                Odczyt tekstu z pliku: {seconds(meta.timings.read)}. Rysowanie stron:{' '}
                {seconds(meta.timings.render)}. Odczyt obrazu stron (OCR, w tle podczas rysowania):{' '}
                {seconds(meta.timings.ocr)}
                {meta.timings.ocrService !== undefined &&
                  `, w tym najdłuższa paczka w usłudze ${seconds(meta.timings.ocrService)} i najdłuższe czekanie w kolejce ${seconds(meta.timings.ocrQueue ?? 0)}`}
                . Analiza AI: {seconds(meta.timings.analysis)}
                {meta.timings.questions &&
                  meta.timings.questions.length > 0 &&
                  ` (pytania: ${meta.timings.questions
                    .map(
                      (entry) =>
                        `${QUESTION_LABELS[entry.question] ?? entry.question} ${seconds(entry.ms)}`,
                    )
                    .join(', ')})`}
                . Kontrola wyniku: {seconds(meta.timings.verify)}. Etapy częściowo się nakładają,
                więc ich suma bywa większa niż czas całości.
              </p>
            </details>
          )}
          <p className="tip">
            Model: {meta.model} · czas od wyboru pliku do sprawdzonego wyniku:{' '}
            {seconds(meta.durationMs)}
          </p>
        </section>

        <section id="sec-json" aria-labelledby="json-title">
          <div className="section-head">
            <h2 id="json-title">Podgląd JSON</h2>
            <button type="button" onClick={() => void copyJson()}>
              {copyState === 'copied' ? 'Skopiowano' : 'Kopiuj'}
            </button>
          </div>
          {copyState === 'failed' && (
            <p className="tip" role="status">
              Przeglądarka nie pozwoliła skopiować automatycznie. Podgląd został zaznaczony: wciśnij
              Ctrl+C (na Macu ⌘+C) albo użyj przycisku „Pobierz JSON”.
            </p>
          )}
          {/* tabIndex pozwala przewijać podgląd strzałkami na klawiaturze */}
          <pre
            className="json"
            ref={jsonBox}
            tabIndex={0}
            aria-label="Wynik analizy w formacie JSON"
          >
            {json}
          </pre>
        </section>
      </div>
    </>
  );
}
