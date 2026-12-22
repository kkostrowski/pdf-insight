import {
  AnalysisSchema,
  type Analysis,
  type Discrepancy,
  type ModelResponse,
} from '../../shared/schema';
import { addPeriod, DEADLINE_ASSUMPTIONS, periodLabel } from './deadlines';
import { buildFindings } from './findings';
import { formatDate } from './format';
import { certaintyOf } from './issues';
import { CHECKED } from './merge';
import { AppError, type MergedPage } from './types';
import {
  basisClash,
  clausesAt,
  clausesOf,
  currenciesBeside,
  currencyAgrees,
  dateCandidates,
  expandedAmount,
  findQuotes,
  hasNumber,
  mentionsMultiplier,
  numberCandidates,
  numberStyle,
  sameWording,
  supportsAmount,
  textAround,
  usesMonthFirstDates,
  wordsBeside,
  type QuoteMatch,
} from './verify';

interface BuildInput {
  fileName: string;
  totalPages: number;
  pages: MergedPage[];
  model: string;
  response: ModelResponse;
  durationMs: number;
}

/** Cytat odnaleziony w dokumencie: strona, dosłowne słowa i wszystkie ich położenia na stronie. */
interface Place {
  page: MergedPage;
  quote: string;
  matches: QuoteMatch[];
}

/** Jedno konkretne miejsce w dokumencie: strona, cytat i jego położenie. */
interface Spot {
  page: number;
  quote: string;
  match: QuoteMatch;
}

/**
 * Czy pozycja na liście kwot nie jest kwotą. Dwa przypadki, które model czasem wpisuje:
 *  - liczba stoi w cytacie wyłącznie jako procent ("30% wynagrodzenia"),
 *  - wartość 0, której w cytacie nie ma (model wpisał zero, bo nie znalazł liczby).
 */
function isFiller(quote: string, value: number): boolean {
  if (value === 0) return !hasNumber(quote, 0);
  return hasNumber(quote, value) && !hasNumber(quote.replace(/\d[\d.,]*\s?%/g, ' '), value);
}

/**
 * Czy dwa słowa to odmiany tego samego wyrazu ("zaliczkę" i "zaliczka"): bez cyfr,
 * ze wspólnym początkiem, różniące się najwyżej końcówką.
 */
function sameStem(written: string, inDocument: string): boolean {
  const word = written.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  if (/\d/.test(word + inDocument)) return false;
  let shared = 0;
  while (shared < word.length && word[shared] === inDocument[shared]) shared++;
  return shared >= 3 && shared >= Math.max(word.length, inDocument.length) - 3;
}

/** Wersja cytatu do odszukania i warunek, który muszą spełnić słowa stojące obok niej na stronie. */
interface QuoteVariant {
  text: string;
  fits: (beside: { before: string; after: string }) => boolean;
}

/**
 * Wersje cytatu, których szukamy w dokumencie: cały, a potem bez pierwszego albo bez
 * ostatniego słowa. Model czasem odmienia skrajne słowo inaczej niż dokument, choć reszta
 * jest dosłowna. Skróconą wersję przyjmujemy tylko wtedy, gdy na stronie w tym miejscu stoi
 * inna odmiana tego samego wyrazu. Dzięki temu nie da się "zgubić" liczby, przeczenia
 * ani słowa "netto", którego w dokumencie nie ma. Pokazujemy tylko dosłowną resztę.
 */
function quoteVariants(quote: string): QuoteVariant[] {
  const words = quote.trim().split(/\s+/);
  const whole: QuoteVariant = { text: quote, fits: () => true };
  if (words.length < 4) return [whole];
  return [
    whole,
    { text: words.slice(1).join(' '), fits: (beside) => sameStem(words[0], beside.before) },
    {
      text: words.slice(0, -1).join(' '),
      fits: (beside) => sameStem(words[words.length - 1], beside.after),
    },
  ];
}

/** Usuwa z tekstu daty zapisane cyframi, żeby "30.06.2029" nie było czytane jako liczba 30,06. */
function withoutDates(text: string): string {
  return text.replace(/\d{1,2}[./-]\d{1,2}[./-]\d{4}|\d{4}-\d{2}-\d{2}/g, ' ');
}

/**
 * Liczba z opisu warta sprawdzenia: kwota (stoi przy niej waluta), liczba od 1000 w górę
 * albo z ułamkiem. Nie sam rok ("2027") i nie małe liczby ze zwykłych zdań ("4 instancje").
 */
function isNotable(value: number, context: string): boolean {
  const year = Number.isInteger(value) && value >= 1900 && value <= 2100;
  const large = value >= 1000 || !Number.isInteger(value);
  return (large && !year) || currenciesBeside(context, value).size > 0;
}

/**
 * Sprawdza opis pozycji (pisze go model) z tym, co dokument podaje tuż przy wartości.
 * Potwierdzony cytat dowodzi samej wartości, a nie opisu: model może przypisać dacie cudzą
 * kwotę albo nazwać kwotę netto kwotą brutto. Zwraca opis wątpliwości albo null.
 * "nearby" to części zdania, w których stoi wartość; "own" to sama wartość (jej nie sprawdzamy).
 * "elsewhere" podaje wszystkie części zdań w dokumencie, w których stoi ta wartość: opis może
 * słusznie przywołać coś, co dokument łączy z nią w innym miejscu (np. w aneksie).
 */
function contextDoubt(
  context: string,
  nearby: string,
  monthFirst: boolean,
  own: { number?: number; date?: string },
  elsewhere: () => string[],
): string | null {
  const datesNearby = dateCandidates(nearby, monthFirst);
  const strayDate = [...dateCandidates(context, monthFirst)].find(
    (date) =>
      date !== own.date &&
      !datesNearby.has(date) &&
      !elsewhere().some((clause) => dateCandidates(clause, monthFirst).has(date)),
  );
  if (strayDate) {
    return `Opis wymienia datę ${formatDate(strayDate)}, a dokument nie podaje jej w tej samej części zdania.`;
  }
  const strayNumber = [...numberCandidates(withoutDates(context))].find(
    (value) =>
      isNotable(value, context) &&
      value !== own.number &&
      !hasNumber(nearby, value) &&
      !elsewhere().some((clause) => hasNumber(clause, value)),
  );
  if (strayNumber !== undefined) {
    const shown = new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 2 }).format(strayNumber);
    return `Opis wymienia liczbę ${shown}, a dokument nie podaje jej w tej samej części zdania.`;
  }
  const clash = basisClash(context, nearby);
  return clash ? `Opis mówi „${clash[0]}”, a dokument w tym miejscu: „${clash[1]}”.` : null;
}

/** Waga rozbieżności i to, czy wymaga sprawdzenia, zależnie od jej rodzaju. */
const KIND_RANK: Record<Discrepancy['kind'], Pick<Discrepancy, 'severity' | 'status'>> = {
  conflict: { severity: 'high', status: 'needs_review' },
  deadline: { severity: 'high', status: 'needs_review' },
  reading_error: { severity: 'medium', status: 'needs_review' },
  approximation: { severity: 'medium', status: 'needs_review' },
  // Aneks albo korekta to zamierzona zmiana, a nie błąd: tylko informujemy.
  amendment: { severity: 'info', status: 'information' },
};

/** Czy dwa miejsca w dokumencie nachodzą na siebie (ta sama strona i wspólne znaki). */
function overlaps(a: Spot, b: Spot): boolean {
  return a.page === b.page && a.match.start < b.match.end && b.match.start < a.match.end;
}

/**
 * Wybiera dla dwóch cytatów po jednym położeniu tak, żeby były to dwa niezależne miejsca
 * dokumentu. Zwraca null, gdy oba cytaty pochodzą z tego samego wystąpienia
 * (np. "5 000 zł" i "wysokości 5 000 zł" z jednego zdania).
 */
function apart(first: Place, second: Place): [Spot, Spot] | null {
  for (const a of first.matches) {
    for (const b of second.matches) {
      if (first.page !== second.page || a.end <= b.start || b.end <= a.start) {
        return [
          { page: first.page.page, quote: first.quote, match: a },
          { page: second.page.page, quote: second.quote, match: b },
        ];
      }
    }
  }
  return null;
}

/**
 * Składa końcowy wynik (schemat z briefu) z odpowiedzi modelu i wiedzy aplikacji.
 *
 * Co wpisuje kod, a nie model: nazwę pliku, liczbę stron, źródło każdej kwoty i daty,
 * wynik kontroli ("verified"), wyliczenia terminów, metadane i ostrzeżenia.
 * Na końcu całość przechodzi walidację schematem: dopiero wtedy wolno ją pokazać (F-04).
 */
export function buildAnalysis(input: BuildInput): Analysis {
  const { pages, response } = input;
  const byPage = new Map(pages.map((page) => [page.page, page]));
  const fullText = pages.map((page) => page.text).join('\n');
  const monthFirst = usesMonthFirstDates(fullText);
  // Jak dokument zapisuje liczby: czy przecinek i kropka grupują tysiące, czy oddzielają ułamek.
  const style = numberStyle(fullText);
  const allDates = dateCandidates(fullText, monthFirst);

  /**
   * Szuka miejsca, w którym cytat naprawdę stoi w dokumencie. Najpierw strona podana przez
   * model. Gdy tam go nie ma, a w całym dokumencie stoi dokładnie na jednej stronie, bierzemy
   * tę (model pomylił numer). Gdy nie ma go nigdzie albo jest na kilku stronach: null.
   * Zwraca stronę, tę wersję cytatu, która faktycznie stoi w tekście, i jej położenia.
   */
  const locate = (quote: string, cited: number): Place | null => {
    for (const variant of quoteVariants(quote)) {
      const on = (page: MergedPage): Place => ({
        page,
        quote: variant.text,
        matches: findQuotes(page.text, variant.text).filter((match) =>
          variant.fits(wordsBeside(page.text, match)),
        ),
      });
      const citedPage = byPage.get(cited);
      const here = citedPage ? on(citedPage) : null;
      if (here && here.matches.length > 0) return here;
      const holders = pages.map(on).filter((place) => place.matches.length > 0);
      if (holders.length === 1) return holders[0];
    }
    return null;
  };

  /**
   * Części zdania przy cytacie, w których stoi sprawdzana wartość. Gdy cytat obejmuje kilka
   * części zdania, liczy się tylko ta z wartością: to jej dotyczy opis.
   */
  const nearby = (place: Place, holds: (clause: string) => boolean): string => {
    const clauses = clausesAt(place.page.text, place.matches[0]);
    const own = clauses.filter(holds);
    return (own.length > 0 ? own : clauses).join(' ');
  };

  /** Wszystkie części zdań w dokumencie, w których stoi dana wartość (liczone przy pierwszej potrzebie). */
  let documentClauses: string[] | null = null;
  const clausesWith = (holds: (clause: string) => boolean) => (): string[] => {
    documentClauses ??= pages.flatMap((page) => clausesOf(page.text).map((clause) => clause.text));
    return documentClauses.filter(holds);
  };

  /** Przepuszcza każdy klucz tylko raz: tak odsiewamy dokładne powtórzenia na listach. */
  const seenKeys = new Set<string>();
  const firstTime = (key: string): boolean => {
    if (seenKeys.has(key)) return false;
    seenKeys.add(key);
    return true;
  };

  // Kontrola kwot i dat z treścią dokumentu. Trzy możliwe wyniki:
  //  - cytat stoi na stronie i zawiera tę wartość (kwota: także walutę): potwierdzona,
  //  - wartość jest w dokumencie, ale cytat jej nie dowodzi: zostaje jako "niepotwierdzona",
  //    a nieodnaleziony cytat znika (parafrazy nie pokazujemy jako dosłownego cytatu),
  //  - wartości nie ma nigdzie w dokumencie: model ją wyliczył albo zmyślił, więc ją pomijamy.
  // Osobno sprawdzamy opis potwierdzonej pozycji (contextDoubt).
  const amountsInDocument = response.amounts.filter((amount) => hasNumber(fullText, amount.value));
  const money = amountsInDocument.filter((amount) => !isFiller(amount.quote, amount.value));
  // Kwoty odrzucone, bo nie dało się potwierdzić ich skali (tysiące, miliony, miliardy).
  const scaleDoubts: Array<{ value: number; currency: string; context: string; page: number }> = [];
  const amountRows = money
    .map((original) => {
      const place = locate(original.quote, original.sourcePage);
      // Model czasem przepisuje samą liczbę sprzed mnożnika ("38,4" z zapisu "38,4 mld zł").
      // Rozwijamy ją do pełnej kwoty tylko wtedy, gdy cytat jest jednoznaczny i to samo
      // mówi strona w każdym miejscu, w którym ten cytat stoi.
      const expanded = place
        ? expandedAmount(place.quote, original.value, original.currency)
        : null;
      const scaleProven =
        expanded !== null &&
        place !== null &&
        place.matches.every(
          (match) =>
            supportsAmount(place.page.text, match, expanded, style) &&
            expandedAmount(
              textAround(place.page.text, match, 0),
              original.value,
              original.currency,
            ) === expanded,
        );
      const amount = scaleProven ? { ...original, value: expanded } : original;
      // Potwierdzona jest kwota, którą cytat zawiera jako całą liczbę (a nie jej końcówkę albo
      // liczbę sprzed mnożnika) i przy której stoi podana waluta.
      const verified =
        place !== null &&
        hasNumber(place.quote, amount.value) &&
        place.matches.every((match) =>
          supportsAmount(place.page.text, match, amount.value, style),
        ) &&
        currencyAgrees(amount.currency, amount.value, [
          place.quote,
          textAround(place.page.text, place.matches[0]),
          place.page.text,
          fullText,
        ]);
      // Strona do pokazania: ta z cytatem, potem podana przez model, na końcu pierwsza z tą liczbą.
      const shown =
        place?.page ??
        byPage.get(amount.sourcePage) ??
        pages.find((candidate) => hasNumber(candidate.text, amount.value)) ??
        pages[0];
      const item = {
        ...amount,
        quote: place?.quote ?? '',
        sourcePage: shown.page,
        sourceType: shown.source,
        verified,
        contextIssue:
          place && verified
            ? contextDoubt(
                amount.context,
                nearby(place, (clause) => hasNumber(clause, amount.value)),
                monthFirst,
                { number: amount.value },
                clausesWith((clause) => hasNumber(clause, amount.value)),
              )
            : null,
      };
      return { item, place, original };
    })
    // Niepotwierdzona kwota, przy której opis albo cytat mówi o tysiącach, milionach lub
    // miliardach, nie trafia do tabeli: jej wartość może być błędna o kilka rzędów wielkości.
    // Idzie do ostrzeżeń razem z odpowiedzią modelu, żeby człowiek mógł ją sprawdzić.
    .filter(({ item, original }) => {
      if (item.verified || !mentionsMultiplier(`${original.context} ${original.quote}`))
        return true;
      scaleDoubts.push({
        value: original.value,
        currency: original.currency,
        context: original.context,
        page: item.sourcePage,
      });
      return false;
    })
    .filter(({ item }) =>
      firstTime(`${item.value}|${item.currency}|${item.sourcePage}|${item.quote || item.context}`),
    )
    .map((row, index) => ({ ...row, item: { id: `a${index + 1}`, ...row.item } }));

  const datesInDocument = response.dates
    .map((date) => ({ date, place: locate(date.quote, date.sourcePage) }))
    // Która data zostaje. Rozstrzyga cytat, jeśli go odnaleziono:
    //  - kod czyta w cytacie daty: zostaje tylko data, która jest wśród nich (inna znaczy,
    //    że model swoją wyliczył albo pomylił),
    //  - kod nie umie przeczytać w cytacie daty (np. miesiąc w innym języku): cytat musi
    //    zawierać rok i dzień tej daty jako osobne liczby. Sam miesiąc i rok ("od lipca
    //    2022 r.") nie uzasadniają dnia, który model dopisał od siebie.
    // Bez odnalezionego cytatu albo bez roku w cytacie data zostaje (jako niepotwierdzona)
    // tylko wtedy, gdy jest wypisana gdzieś w dokumencie.
    .filter(({ date, place }) => {
      if (!place) return allDates.has(date.date);
      const readable = dateCandidates(place.quote, monthFirst);
      if (readable.size > 0) return readable.has(date.date);
      const numbers: string[] = place.quote.match(/\d+/g) ?? [];
      if (!numbers.includes(date.date.slice(0, 4))) return allDates.has(date.date);
      const day = Number(date.date.slice(-2));
      return numbers.some((number) => number.length <= 2 && Number(number) === day);
    });
  const dateRows = datesInDocument
    .map(({ date, place }) => {
      const holds = (text: string) => dateCandidates(text, monthFirst).has(date.date);
      const verified = place !== null && holds(place.quote);
      const shown =
        place?.page ??
        byPage.get(date.sourcePage) ??
        pages.find((candidate) => holds(candidate.text)) ??
        pages[0];
      const item = {
        ...date,
        quote: place?.quote ?? '',
        sourcePage: shown.page,
        sourceType: shown.source,
        verified,
        contextIssue:
          place && verified
            ? contextDoubt(
                date.context,
                nearby(place, holds),
                monthFirst,
                { date: date.date },
                clausesWith(holds),
              )
            : null,
      };
      return { item, place };
    })
    .filter(({ item }) =>
      firstTime(`${item.date}|${item.sourcePage}|${item.quote || item.context}`),
    )
    .map((row, index) => ({ ...row, item: { id: `d${index + 1}`, ...row.item } }));
  const amounts = amountRows.map((row) => row.item);
  const dates = dateRows.map((row) => row.item);
  // Co nie weszło do wyniku i dlaczego. Powtórzenie to ta sama pozycja podana dwa razy.
  const omitted = {
    notInDocument:
      response.amounts.length -
      amountsInDocument.length +
      (response.dates.length - datesInDocument.length),
    notMoney: amountsInDocument.length - money.length,
    incomplete: response.incompleteItems ?? 0,
    duplicates:
      money.length - scaleDoubts.length - amounts.length + (datesInDocument.length - dates.length),
  };

  // Terminy podane regułą i datą. Model wskazał trzy fragmenty; tutaj sprawdzamy, czy każdy
  // stoi w dokumencie i zawiera swoją liczbę albo datę, i dopiero wtedy liczymy termin.
  const deadlineChecks = (response.deadlines ?? []).flatMap((item) => {
    const rule = locate(item.ruleQuote, item.rulePage);
    const start = locate(item.startQuote, item.startPage);
    const stated = locate(item.statedQuote, item.statedPage);
    const spots = rule && stated ? apart(rule, stated) : null;
    const result = addPeriod(item.startDate, item.amount, item.unit);
    const proven =
      rule !== null &&
      start !== null &&
      stated !== null &&
      hasNumber(rule.quote, item.amount) &&
      dateCandidates(start.quote, monthFirst).has(item.startDate) &&
      dateCandidates(stated.quote, monthFirst).has(item.statedDate);
    if (!proven || !spots || !result) return [];
    const startSpot = { page: start.page.page, quote: start.quote, match: start.matches[0] };
    return [{ item, result, sources: [spots[0], startSpot, spots[1]] }];
  });
  const deadlineFound = deadlineChecks
    .filter(({ item, result }) => result !== item.statedDate)
    // Model czasem podaje ten sam termin dwa razy (z innym cytatem daty początkowej): zostaje pierwszy.
    .filter(
      ({ sources }, index, all) =>
        !all
          .slice(0, index)
          .some(
            (earlier) =>
              overlaps(sources[0], earlier.sources[0]) && overlaps(sources[2], earlier.sources[2]),
          ),
    );
  const deadlineItems = deadlineFound.map(({ item, result, sources }) => ({
    kind: 'deadline' as const,
    subject: item.startEvent?.trim() ? `Termin liczony od: ${item.startEvent.trim()}` : 'Termin',
    description:
      'Termin wynikający z reguły w dokumencie różni się od daty, którą dokument podaje wprost. Aplikacja nie rozstrzyga, który zapis obowiązuje.',
    sources,
    calculation: {
      result,
      basis: `${periodLabel(item.amount, item.unit)} od ${formatDate(item.startDate)}; dokument podaje ${formatDate(item.statedDate)}`,
      assumptions: DEADLINE_ASSUMPTIONS,
    },
  }));

  // Rozbieżności wskazane przez model. Zostaje tylko taka, której dwa cytaty stoją w dwóch
  // niezależnych miejscach dokumentu i nie są tym samym sformułowaniem. Sprzeczność odpada
  // też wtedy, gdy porównuje różne liczby podane na różnych podstawach (np. netto i brutto).
  const reported = response.discrepancies ?? [];
  const confirmed = reported.flatMap((item) => {
    const [first, second] = item.sources.flatMap((source) => {
      const place = locate(source.quote, source.page);
      return place ? [place] : [];
    });
    const sources = first && second ? apart(first, second) : null;
    if (!sources || sameWording(first.quote, second.quote)) return [];
    const otherBasis =
      basisClash(first.quote, second.quote) !== null &&
      ![...numberCandidates(first.quote)].some((value) => hasNumber(second.quote, value));
    if (item.kind === 'conflict' && otherBasis) return [];
    return [{ ...item, subject: item.subject?.trim() || null, sources, calculation: null }];
  });
  // Tę samą różnicę mogły wskazać oba pytania (zostaje wersja z wyliczeniem terminu) albo model
  // wypisał ją dwa razy, innymi cytatami z tych samych zdań (zostaje pierwsza). Bez tego jedna
  // różnica liczyłaby się w wyniku podwójnie. Samo nachodzenie się miejsc nie wystarcza: jedno
  // zdanie może różnić się od drugiego i ceną, i terminem, a to są dwie osobne rozbieżności.
  // Dlatego patrzymy, czym cytaty się różnią: które liczby i daty stoją tylko po jednej stronie.
  const factsIn = (quote: string) =>
    new Set([
      ...[...numberCandidates(withoutDates(quote))].map(String),
      ...dateCandidates(quote, monthFirst),
    ]);
  const onlyIn = (quote: string, other: string) => {
    const others = factsIn(other);
    return [...factsIn(quote)].filter((fact) => !others.has(fact));
  };
  const samePlace = (a: Spot, b: Spot) =>
    a.page === b.page && a.match.start === b.match.start && a.match.end === b.match.end;
  // Powtórzenie wcześniejszej pozycji: oba miejsca nachodzą na jej miejsca, obie wskazują
  // wspólną różniącą się wartość i żadna nie ma własnej pary różnych wartości (po jednej z
  // każdej strony). Liczba stojąca tylko po jednej stronie (np. rok w dłuższym cytacie) drugą
  // rozbieżnością nie jest. Gdy cytaty nie różnią się żadną liczbą ani datą (spór o słowa),
  // powtórzeniem są wyłącznie dokładnie te same miejsca. W razie wątpliwości zostają obie.
  const repeats = ([first, second]: Spot[], earlier: Spot[]) => {
    const [a, b] = overlaps(first, earlier[0]) ? earlier : [earlier[1], earlier[0]];
    if (!overlaps(first, a) || !overlaps(second, b)) return false;
    const mine = [onlyIn(first.quote, second.quote), onlyIn(second.quote, first.quote)];
    const theirs = [onlyIn(a.quote, b.quote), onlyIn(b.quote, a.quote)];
    if (mine.flat().length === 0 || theirs.flat().length === 0) {
      return samePlace(first, a) && samePlace(second, b);
    }
    const shared = mine.some((side, index) => side.some((fact) => theirs[index].includes(fact)));
    const ownPair = (one: string[][], other: string[][]) =>
      one.every((side, index) => side.some((fact) => !other[index].includes(fact)));
    return shared && !ownPair(mine, theirs) && !ownPair(theirs, mine);
  };
  // Powtórzenie terminu: cytaty leżą w miejscach terminu i różnią się czymś, co termin już
  // porównuje (długość okresu, dzień albo rok jednej z dat). Osobną pozycją zostaje dopiero
  // różnica z własną parą wartości po obu stronach (np. dwie wysokości zaliczki); liczba
  // stojąca tylko w jednym cytacie (np. procent w zdaniu z regułą) jej nie tworzy.
  const coveredBy = (deadline: (typeof deadlineFound)[number]['item']) =>
    new Set(
      [deadline.startDate, deadline.statedDate].flatMap((date) => [
        date,
        String(Number(date.slice(0, 4))),
        String(Number(date.slice(8))),
      ]),
    ).add(String(deadline.amount));
  // Czy cytaty mają własną parę różnych wartości, której termin nie porównuje.
  const ownPairBeside = (spots: Spot[], covered: Set<string>) =>
    [onlyIn(spots[0].quote, spots[1].quote), onlyIn(spots[1].quote, spots[0].quote)].every((side) =>
      side.some((fact) => !covered.has(fact)),
    );
  const repeatsDeadline = (spots: Spot[]) =>
    deadlineFound.some(({ item, sources }) => {
      const covered = coveredBy(item);
      const sides = [
        onlyIn(spots[0].quote, spots[1].quote),
        onlyIn(spots[1].quote, spots[0].quote),
      ];
      return (
        spots.every((spot) => sources.some((other) => overlaps(spot, other))) &&
        sides.flat().some((fact) => covered.has(fact)) &&
        !ownPairBeside(spots, covered)
      );
    });
  // Niepoparte powtórzenie terminu: model opisuje sprzeczność datą, którą wyliczony termin już
  // porównuje, ale w jego własnych cytatach tej daty nie ma (np. zamiast terminu płatności
  // zacytował datę wystawienia albo inne zdanie o płatnościach). Warunki: jeden cytat leży w
  // zdaniu z regułą terminu, opis podaje datę wskazaną przez dokument dla tego terminu, żadna
  // data z opisu nie stoi w cytatach pozycji, a cytaty nie mają własnej pary różnych wartości.
  // Taka pozycja nie jest dowodem drugiej niezgodności: nie liczymy jej, a w zakresie kontroli
  // pokazujemy ją jako parę bez właściwego cytatu. W razie wątpliwości pozycja zostaje.
  const restatesDeadline = (item: (typeof confirmed)[number]) =>
    item.kind === 'conflict' &&
    deadlineFound.some(({ item: deadline, sources }) => {
      const named = dateCandidates(item.description, monthFirst);
      const quoted = item.sources.flatMap((spot) => [...dateCandidates(spot.quote, monthFirst)]);
      return (
        item.sources.some((spot) => overlaps(spot, sources[0])) &&
        named.has(deadline.statedDate) &&
        !quoted.some((date) => named.has(date)) &&
        !ownPairBeside(item.sources, coveredBy(deadline))
      );
    });
  const restated = confirmed.filter(restatesDeadline);
  const notRepeated = confirmed.filter(
    (item, index) =>
      !restated.includes(item) &&
      !repeatsDeadline(item.sources) &&
      !confirmed.slice(0, index).some((earlier) => repeats(item.sources, earlier.sources)),
  );
  const facts = [...amountRows, ...dateRows].flatMap(({ item, place }) =>
    place
      ? [{ id: item.id, page: place.page.page, quote: place.quote, match: place.matches[0] }]
      : [],
  );
  const order = ['high', 'medium', 'info'];
  const discrepancies = [...deadlineItems, ...notRepeated]
    .map((item) => ({ ...item, ...KIND_RANK[item.kind] }))
    .sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity))
    .map((item, index) => ({
      id: `r${index + 1}`,
      kind: item.kind,
      severity: item.severity,
      certainty: certaintyOf(item.kind, item.calculation !== null),
      status: item.status,
      subject: item.subject,
      description: item.description,
      sources: item.sources.map(({ page, quote }) => ({ page, quote })),
      // Kwoty i daty, których cytaty leżą w tych samych miejscach co cytaty rozbieżności.
      related: facts
        .filter((fact) => item.sources.some((spot) => overlaps(spot, fact)))
        .map((fact) => fact.id),
      calculation: item.calculation,
    }));

  // Zwykłe powiązania: pary, o których model napisał, że mówią to samo o tej samej sprawie.
  // Do wyniku wchodzi tylko para, która przeszła wszystkie kontrole aplikacji:
  //  - oba cytaty stoją w dokumencie, w dwóch różnych miejscach,
  //  - oba podają tę samą wartość: wspólną kwotę albo dużą liczbę (nie sam rok czy numer
  //    punktu) albo tę samą pełną datę; samo podobieństwo słów nie wystarcza,
  //  - żaden cytat nie podaje innej pełnej daty niż drugi (inny okres to inna sprawa),
  //  - nie stoją na różnych podstawach (netto i brutto to dwie różne kwoty),
  //  - para nie jest już pokazana jako rozbieżność.
  // Sama zgodność kwot też nie wystarcza: bez oceny modelu, że to ta sama sprawa, i bez
  // nazwanego przedmiotu powiązanie w ogóle nie powstaje.
  const relations = (response.relations ?? [])
    .flatMap((item) => {
      const [first, second] = item.sources.flatMap((source) => {
        const place = locate(source.quote, source.page);
        return place ? [place] : [];
      });
      const sources = first && second ? apart(first, second) : null;
      if (!sources) return [];
      const firstDates = dateCandidates(first.quote, monthFirst);
      const secondDates = dateCandidates(second.quote, monthFirst);
      const sameDate = [...firstDates].some((date) => secondDates.has(date));
      const otherPeriod = firstDates.size > 0 && secondDates.size > 0 && !sameDate;
      const sameNumber = [...numberCandidates(withoutDates(first.quote))].some(
        (value) => isNotable(value, first.quote) && hasNumber(withoutDates(second.quote), value),
      );
      if (otherPeriod || !(sameNumber || sameDate)) return [];
      if (basisClash(first.quote, second.quote) !== null) return [];
      return [{ subject: item.subject.trim(), sources }];
    })
    .filter(
      (item, index, list) =>
        // Ta sama para miejsc tylko raz i nigdy obok rozbieżności o tych samych miejscach.
        list.findIndex((other) =>
          item.sources.every((spot) => other.sources.some((taken) => overlaps(spot, taken))),
        ) === index &&
        !discrepancies.some((known) =>
          item.sources.every((spot) =>
            known.sources.some(
              (source) => source.page === spot.page && sameWording(source.quote, spot.quote),
            ),
          ),
        ),
    )
    .map((item, index) => ({
      id: `p${index + 1}`,
      subject: item.subject,
      sources: item.sources.map(({ page, quote }) => ({ page, quote })),
      related: facts
        .filter((fact) => item.sources.some((spot) => overlaps(spot, fact)))
        .map((fact) => fact.id),
    }));

  // Zakres kontroli spójności. Starszy serwer nie przysyła pola "consistency": wtedy wiemy
  // tylko, czy lista rozbieżności w ogóle przyszła.
  const asked = response.consistency ?? {
    parts: 1,
    pairsAnswered: response.discrepancies ? 1 : 0,
    deadlinesAnswered: response.deadlines ? 1 : 0,
    timedOut: false,
    pairs: reported.length,
  };
  const answered = asked.pairsAnswered + asked.deadlinesAnswered;
  const consistencyCheck = {
    status:
      answered === 0
        ? asked.timedOut
          ? ('timeout' as const)
          : ('skipped' as const)
        : asked.parts === 1 && answered === 2
          ? ('completed' as const)
          : ('partial' as const),
    parts: asked.parts,
    // Para opisana datą, której nie ma w jej cytatach, liczy się jako niesprawdzona.
    pairsCompared: Math.max(0, asked.pairs - restated.length),
    pairsIncomplete: (response.consistency?.incompletePairs ?? 0) + restated.length,
    deadlinesCompared: deadlineChecks.length,
    rejected:
      reported.length -
      confirmed.length +
      (response.deadlines?.length ?? 0) -
      deadlineChecks.length,
  };

  // Liczby w podsumowaniu i punktach też muszą pochodzić z dokumentu.
  // Sprawdzamy tylko liczby "znaczące" (od 1000 w górę albo z ułamkiem); małe liczby
  // całkowite pojawiają się w zwykłych zdaniach ("dwie strony", "24 miesiące").
  const narrative = withoutDates([...response.summarySentences, ...response.keyPoints].join(' '));
  const unsupported = [...numberCandidates(narrative)].filter(
    (value) => (value >= 1000 || !Number.isInteger(value)) && !hasNumber(fullText, value),
  );

  const hiddenPages = pages.filter((page) => page.hiddenLines > 0).map((page) => page.page);
  const imagePages = pages.filter((page) => page.source !== 'text' && page.text).map((p) => p.page);
  // Porównana jest strona z dwoma połączonymi odczytami albo strona naprawdę pusta
  // (plik bez tekstu, OCR nic nie widzi, obraz pusty).
  const compared = pages.filter((page) => CHECKED.includes(page.check)).map((page) => page.page);
  // Strona bez żadnego tekstu jest "nieodczytana", gdy nie wiemy, czy naprawdę jest pusta:
  // OCR zawiódł, uciął odpowiedź, oddał pustą przy niepustym obrazie albo nie był pytany.
  const unreadable = pages
    .filter((page) => !page.text && !CHECKED.includes(page.check))
    .map((page) => page.page);
  // Strony z tekstem z pliku, których nie udało się porównać z obrazem, z podziałem na przyczynę.
  const troubled = (check: MergedPage['check']) =>
    pages.filter((page) => page.check === check && page.text).map((page) => page.page);
  const ocrTrouble = {
    failed: troubled('failed'),
    incomplete: troubled('incomplete'),
    unconfirmed: troubled('unconfirmed'),
  };
  const ocrFailed = pages
    .filter((page) => !CHECKED.includes(page.check) && page.check !== 'skipped' && page.text)
    .map((page) => page.page);
  const notCompared = pages
    .filter((page) => page.check === 'skipped' && page.text)
    .map((page) => page.page);

  const findings = buildFindings({
    totalPages: input.totalPages,
    hiddenPages,
    unreadable,
    ocrTrouble,
    unreadableWhy: pages
      .filter((page) => !page.text && !CHECKED.includes(page.check))
      .map((page) => ({ page: page.page, check: page.check })),
    imagePages,
    notCompared,
    diffPages: pages.filter((page) => page.numberDiff),
    aiInstructionPages: response.aiInstructionPages,
    documentDateUnproven: response.date !== null && !allDates.has(response.date),
    // Rzadko model urywa odpowiedź w połowie: lista dat wraca pusta, choć daty widać w tekście.
    datesMissing: dates.length === 0 && allDates.size >= 3,
    datesInText: allDates.size,
    datesListed: new Set(dates.map((item) => item.date)).size,
    unverified: [...amounts, ...dates].filter((item) => !item.verified).length,
    scaleDoubts,
    doubtful: [...amounts, ...dates].filter((item) => item.contextIssue).length,
    omitted,
    amountsFromModel: response.amounts.length,
    datesFromModel: response.dates.length,
    check: consistencyCheck,
    unsupported,
  });

  const candidate = {
    document: {
      fileName: input.fileName,
      pages: input.totalPages,
      language: response.language,
      type: response.type,
      title: response.title,
      date: response.date,
    },
    summary: response.summarySentences.join(' '),
    keyPoints: response.keyPoints,
    entities: response.entities,
    amounts,
    dates,
    keywords: response.keywords,
    discrepancies,
    relations,
    meta: {
      schemaVersion: '1.4',
      analyzedAt: new Date().toISOString(),
      model: input.model,
      durationMs: Math.round(input.durationMs),
      mode: compared.length === pages.length ? 'full' : 'selective',
      pagesFromImage: imagePages,
      pagesCompared: compared,
      pagesNotCompared: notCompared,
      pagesOcrFailed: ocrFailed,
      pagesUnreadable: unreadable,
      pageChecks: pages.map((page) => ({
        page: page.page,
        source: page.text ? page.source : ('none' as const),
        check: page.check,
      })),
      consistencyCheck,
      omitted,
    },
    findings,
  };

  const checked = AnalysisSchema.safeParse(candidate);
  if (!checked.success) {
    throw new AppError('Wynik analizy nie przeszedł kontroli poprawności. Spróbuj ponownie.', true);
  }
  return checked.data;
}
