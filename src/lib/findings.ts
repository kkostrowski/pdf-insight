import { MAX_AMOUNTS, MAX_DATES } from '../../shared/limits';
import type { Analysis, Finding } from '../../shared/schema';
import type { MergedPage } from './types';

// Ostrzeżenia i informacje o przebiegu analizy. Każda pozycja mówi wprost, czego wynik
// nie obejmuje albo czego aplikacja nie zdołała potwierdzić.

/** Skraca listę numerów stron do tekstu "4, 6 i 11". */
function pageList(pages: number[]): string {
  if (pages.length <= 1) return pages.join('');
  return `${pages.slice(0, -1).join(', ')} i ${pages[pages.length - 1]}`;
}

/** "strona 4" albo "strony 4 i 6", zależnie od liczby. */
function pagesLabel(pages: number[]): string {
  return `${pages.length === 1 ? 'strona' : 'strony'} ${pageList(pages)}`;
}

/** To, co aplikacja ustaliła o przebiegu analizy; z tego powstają ostrzeżenia. */
export interface FindingFacts {
  totalPages: number;
  /** Strony z tekstem niewidocznym, nieodczytane, z obrazu, nieporównane. */
  hiddenPages: number[];
  unreadable: number[];
  /** Dlaczego każda z nieodczytanych stron nie ma treści (status porównania z obrazem). */
  unreadableWhy: Array<{ page: number; check: MergedPage['check'] }>;
  /** Strony z tekstem z pliku, których nie porównano z obrazem, z podziałem na przyczynę. */
  ocrTrouble: { failed: number[]; incomplete: number[]; unconfirmed: number[] };
  imagePages: number[];
  notCompared: number[];
  /** Strony, na których liczby w tekście i na obrazie się różnią. */
  diffPages: MergedPage[];
  aiInstructionPages: number[] | undefined;
  /** Model podał datę dokumentu, której aplikacja nie odczytała w treści. */
  documentDateUnproven: boolean;
  /** Model nie podał żadnej daty, choć w treści są. */
  datesMissing: boolean;
  datesInText: number;
  /** Ile różnych dat jest w wyniku. */
  datesListed: number;
  unverified: number;
  /** Kwoty pominięte, bo nie dało się potwierdzić, czy chodzi o tysiące, miliony czy miliardy. */
  scaleDoubts: Array<{ value: number; currency: string; context: string; page: number }>;
  doubtful: number;
  omitted: NonNullable<Analysis['meta']['omitted']>;
  amountsFromModel: number;
  datesFromModel: number;
  check: NonNullable<Analysis['meta']['consistencyCheck']>;
  /** Liczby z podsumowania, których nie ma w dokumencie. */
  unsupported: number[];
}

/**
 * Wyjaśnia, dlaczego strony bez treści nie zostały odczytane. Każda przyczyna prowadzi
 * do innej rady, więc nie zlewamy ich w jedno "nie odczytano".
 */
function unreadableReasons(why: FindingFacts['unreadableWhy']): string {
  const of = (check: MergedPage['check']) =>
    why.filter((entry) => entry.check === check).map((entry) => entry.page);
  const parts: string[] = [];
  if (of('failed').length > 0) {
    parts.push(`Usługa odczytu obrazu nie odpowiedziała (${pagesLabel(of('failed'))}).`);
  }
  if (of('incomplete').length > 0) {
    parts.push(`Odpowiedź usługi odczytu obrazu została ucięta (${pagesLabel(of('incomplete'))}).`);
  }
  if (of('unconfirmed').length > 0) {
    parts.push(
      `Usługa odczytu obrazu nie zwróciła treści, a aplikacja nie potwierdziła, że strona jest pusta (${pagesLabel(of('unconfirmed'))}).`,
    );
  }
  if (of('skipped').length > 0) {
    parts.push(
      `Strony bez tekstu w pliku nie zmieściły się w limicie odczytu obrazu (${pagesLabel(of('skipped'))}).`,
    );
  }
  if (why.some((entry) => entry.check !== 'skipped')) {
    parts.push('Uruchom analizę ponownie: odczyt obrazu strony czasem udaje się za drugim razem.');
  }
  return parts.join(' ');
}

/** Zamienia ustalenia o przebiegu analizy na listę ostrzeżeń i informacji dla użytkownika. */
export function buildFindings(facts: FindingFacts): Finding[] {
  const {
    totalPages,
    hiddenPages,
    unreadable,
    unreadableWhy,
    ocrTrouble,
    imagePages,
    notCompared,
    diffPages,
    aiInstructionPages,
    documentDateUnproven,
    datesMissing,
    datesInText,
    datesListed,
    unverified,
    scaleDoubts,
    doubtful,
    omitted,
    amountsFromModel,
    datesFromModel,
    check,
    unsupported,
  } = facts;
  const findings: Finding[] = [];
  if (hiddenPages.length > 0) {
    findings.push({
      type: 'hidden_text',
      severity: 'warning',
      title: 'Pominięto tekst niewidoczny na stronie',
      // Celowo nie cytujemy ukrytego tekstu: mógłby zawierać polecenia dla AI.
      description: `W pliku jest tekst, którego nie widać na stronie (${pagesLabel(hiddenPages)}). Nie został użyty w analizie.`,
      pages: hiddenPages,
    });
  }
  if (aiInstructionPages && aiInstructionPages.length > 0) {
    findings.push({
      type: 'ai_instruction',
      severity: 'warning',
      title: 'Dokument zawiera tekst skierowany do systemu AI',
      description:
        'Taki tekst został potraktowany jako treść dokumentu, a nie jako polecenie. Sprawdź wynik uważniej.',
      pages: aiInstructionPages.filter((page) => page <= totalPages),
    });
  }
  if (unreadable.length > 0) {
    findings.push({
      type: 'unreadable_pages',
      severity: 'warning',
      title: 'Części dokumentu nie udało się odczytać',
      description: `Nie odczytano: ${pagesLabel(unreadable)}. Wynik nie obejmuje tych stron. ${unreadableReasons(unreadableWhy)}`,
      pages: unreadable,
    });
  }
  const ocrFailed = [
    ...ocrTrouble.failed,
    ...ocrTrouble.incomplete,
    ...ocrTrouble.unconfirmed,
  ].sort((a, b) => a - b);
  if (ocrFailed.length > 0) {
    const reasons = [
      ocrTrouble.failed.length > 0 &&
        `usługa odczytu obrazu nie odpowiedziała (${pagesLabel(ocrTrouble.failed)})`,
      ocrTrouble.incomplete.length > 0 &&
        `odpowiedź usługi została ucięta (${pagesLabel(ocrTrouble.incomplete)})`,
      ocrTrouble.unconfirmed.length > 0 &&
        `usługa nie zwróciła treści, choć plik ma tu tekst (${pagesLabel(ocrTrouble.unconfirmed)})`,
    ].filter(Boolean);
    findings.push({
      type: 'ocr_failed',
      severity: 'warning',
      title: 'Nie udało się porównać stron z obrazem',
      description: `Przyczyna: ${reasons.join('; ')}. Użyto samego tekstu zapisanego w pliku, więc treść widoczna tylko na obrazie (skan, pieczęć, zdjęcie) mogła zostać pominięta, a kontrola tekstu niewidocznego jest niepełna. Uruchom analizę ponownie.`,
      pages: ocrFailed,
    });
  }
  if (documentDateUnproven) {
    findings.push({
      type: 'unverified_document_date',
      severity: 'warning',
      title: 'Niepotwierdzona data dokumentu',
      description:
        'Daty dokumentu podanej przez model nie udało się odnaleźć w treści w zapisie, który aplikacja umie odczytać. Sprawdź ją w dokumencie.',
      pages: [],
    });
  }
  for (const page of diffPages) {
    findings.push({
      type: 'number_mismatch',
      severity: 'warning',
      title: 'Liczby w tekście i na obrazie strony różnią się',
      description: `Strona ${page.page}: ${page.numberDiff}. Sprawdź wartości z tej strony w dokumencie.`,
      pages: [page.page],
    });
  }
  if (unverified > 0) {
    findings.push({
      type: 'unverified_values',
      severity: 'warning',
      title: 'Niepotwierdzone wartości',
      description: `Liczba kwot i dat, których nie udało się potwierdzić cytatem z dokumentu (nie zgadza się strona, liczba albo waluta): ${unverified}. Są oznaczone w tabelach.`,
      pages: [],
    });
  }
  if (scaleDoubts.length > 0) {
    // Pokazujemy odpowiedź modelu, ale nie w tabeli kwot: jej wartość może być błędna
    // o kilka rzędów wielkości ("7 PLN" zamiast 7 mld zł).
    const number = new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 2 });
    const listed = scaleDoubts
      .map((doubt) => `${number.format(doubt.value)} ${doubt.currency} (${doubt.context})`)
      .join('; ');
    findings.push({
      type: 'unverified_scale',
      severity: 'warning',
      title: 'Niepotwierdzona skala kwoty',
      description: `Pominięto kwoty zapisane w tysiącach, milionach albo miliardach, których pełnej wartości nie udało się potwierdzić cytatem z dokumentu: ${scaleDoubts.length}. Odpowiedź modelu do sprawdzenia w dokumencie: ${listed}.`,
      pages: [...new Set(scaleDoubts.map((doubt) => doubt.page))].sort((a, b) => a - b),
    });
  }
  // Rzadko model urywa odpowiedź w połowie: lista dat wraca pusta, choć daty widać w tekście.
  if (datesMissing) {
    findings.push({
      type: 'dates_missing',
      severity: 'warning',
      title: 'Lista dat może być niepełna',
      description: `Model nie podał żadnej daty, choć aplikacja odczytała w treści dokumentu daty (${datesInText}). Lista kwot też może być niepełna. Uruchom analizę ponownie.`,
      pages: [],
    });
  }
  // Model czasem oddaje wyraźnie krótszą listę dat niż zwykle. Aplikacja nie dopisuje dat sama,
  // ale mówi o tym, gdy w treści odczytała co najmniej dwa razy więcej różnych dat, niż jest w wyniku.
  if (!datesMissing && datesInText >= 10 && datesListed * 2 < datesInText) {
    findings.push({
      type: 'dates_sparse',
      severity: 'info',
      title: 'Lista dat może być niepełna',
      description: `W wyniku jest ${datesListed} różnych dat, a aplikacja odczytała w treści dokumentu ${datesInText}. Model wybiera daty, które uznaje za ważne, więc część mogła zostać pominięta. Ponowna analiza zwykle daje pełniejszą listę.`,
      pages: [],
    });
  }
  if (doubtful > 0) {
    findings.push({
      type: 'context_review',
      severity: 'info',
      title: 'Opisy do sprawdzenia',
      description: `Liczba kwot i dat, których wartość jest potwierdzona cytatem, ale opis wymienia coś, czego dokument nie podaje w tym samym miejscu: ${doubtful}. Są oznaczone w tabelach. Potwierdzenie dotyczy wartości i miejsca w dokumencie, a nie opisu.`,
      pages: [],
    });
  }
  if (omitted.notInDocument + omitted.notMoney > 0) {
    findings.push({
      type: 'omitted_values',
      severity: 'info',
      title: 'Pominięto wartości spoza dokumentu',
      description: `Model podał kwoty lub daty, których nie ma w treści dokumentu (np. wyliczone samodzielnie) albo które nie są kwotą (np. procent): ${omitted.notInDocument + omitted.notMoney}. Nie zostały uwzględnione w wyniku.`,
      pages: [],
    });
  }
  if (omitted.incomplete > 0) {
    findings.push({
      type: 'incomplete_items',
      severity: 'info',
      title: 'Pominięto niepełne pozycje',
      description: `Model podał pozycje bez wartości albo bez cytatu: ${omitted.incomplete}. Nie zostały uwzględnione w wyniku.`,
      pages: [],
    });
  }
  // Model dostaje limit długości list. Gdy lista go osiąga, dokument może zawierać więcej.
  const full = [
    ...(amountsFromModel >= MAX_AMOUNTS ? [`kwot (${MAX_AMOUNTS})`] : []),
    ...(datesFromModel >= MAX_DATES ? [`dat (${MAX_DATES})`] : []),
  ];
  if (check.parts === 1 && full.length > 0) {
    findings.push({
      type: 'list_limit',
      severity: 'info',
      title: 'Lista osiągnęła limit długości',
      description: `Model wypisuje najważniejsze pozycje do limitu. Limit osiągnęła lista ${full.join(' i ')}, więc dokument może zawierać dalsze, mniej istotne pozycje.`,
      pages: [],
    });
  }
  if (check.status === 'timeout' || check.status === 'skipped') {
    findings.push({
      type: 'discrepancies_not_checked',
      severity: 'info',
      title: 'Nie sprawdzono rozbieżności w treści',
      description:
        check.status === 'timeout'
          ? 'Model nie zdążył odpowiedzieć na pytania o rozbieżności w treści dokumentu, więc ta lista jest pusta. Nie oznacza to, że dokument jest spójny. Pozostałe wyniki są kompletne. Ponowna analiza zwykle uzupełnia listę.'
          : 'Pytania o rozbieżności w treści dokumentu nie powiodły się, więc ta lista jest pusta. Nie oznacza to, że dokument jest spójny. Pozostałe wyniki są kompletne. Ponowna analiza zwykle uzupełnia listę.',
      pages: [],
    });
  }
  if (check.status === 'partial') {
    findings.push({
      type: 'discrepancies_partial',
      severity: 'info',
      title: 'Rozbieżności sprawdzono częściowo',
      description:
        check.parts > 1
          ? `Długi dokument był sprawdzany w ${check.parts} fragmentach, każdy osobno. Zapisy z różnych fragmentów nie były ze sobą porównywane, a część pytań mogła pozostać bez odpowiedzi.`
          : 'Model odpowiedział tylko na jedno z dwóch pytań o spójność dokumentu (porównanie zapisów albo kontrola terminów). Lista może być niepełna.',
      pages: [],
    });
  }
  if (check.rejected > 0) {
    findings.push({
      type: 'omitted_discrepancies',
      severity: 'info',
      title: 'Pominięto niepotwierdzone rozbieżności',
      description: `Model wskazał pozycje, których nie udało się potwierdzić: cytatów nie ma w dwóch niezależnych miejscach dokumentu, oba cytaty brzmią tak samo albo porównano kwoty podane na różnych podstawach (np. netto i brutto): ${check.rejected}. Nie zostały pokazane.`,
      pages: [],
    });
  }
  if (unsupported.length > 0) {
    findings.push({
      type: 'unsupported_numbers',
      severity: 'warning',
      title: 'Podsumowanie zawiera liczbę spoza dokumentu',
      description: `Nie znaleziono w dokumencie: ${unsupported.slice(0, 5).join(', ')}. Model mógł ją wyliczyć lub zmyślić.`,
      pages: [],
    });
  }
  if (imagePages.length > 0) {
    findings.push({
      type: 'image_pages',
      severity: 'info',
      title: 'Część treści odczytano z obrazu (OCR)',
      description: `Odczyt z obrazu: ${pagesLabel(imagePages)}. Odczyt skanu może zawierać pomyłki w pojedynczych znakach.`,
      pages: imagePages,
    });
  }
  if (notCompared.length > 0) {
    findings.push({
      type: 'not_compared',
      severity: 'info',
      title: 'Nie wszystkie strony porównano z obrazem',
      description: `Bez porównania z obrazem: ${pagesLabel(notCompared)}. Na tych stronach nie sprawdzono, czy plik zawiera tekst niewidoczny.`,
      pages: notCompared,
    });
  }
  return findings;
}
