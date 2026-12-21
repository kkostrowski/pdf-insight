import {
  AnalysisSchema,
  type Analysis,
  type Finding,
  type ModelResponse,
} from '../../shared/schema';
import { AppError, type MergedPage } from './types';
import {
  currencyAgrees,
  dateCandidates,
  findQuote,
  hasNumber,
  numberCandidates,
  usesMonthFirstDates,
} from './verify';

interface BuildInput {
  fileName: string;
  totalPages: number;
  pages: MergedPage[];
  model: string;
  response: ModelResponse;
  durationMs: number;
}

/** Skraca listę numerów stron do tekstu "4, 6 i 11". */
function pageList(pages: number[]): string {
  if (pages.length <= 1) return pages.join('');
  return `${pages.slice(0, -1).join(', ')} i ${pages[pages.length - 1]}`;
}

/** "strona 4" albo "strony 4 i 6", zależnie od liczby. */
function pagesLabel(pages: number[]): string {
  return `${pages.length === 1 ? 'strona' : 'strony'} ${pageList(pages)}`;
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

/** Najwięcej tyle rozbieżności pokazujemy. Dłuższa lista przestaje być czytelna. */
const MAX_DISCREPANCIES = 8;

/**
 * Wersje cytatu, których szukamy w dokumencie: cały, a potem bez pierwszego albo bez
 * ostatniego słowa. Model czasem zmienia skrajne słowo (np. odmienia je inaczej niż
 * w dokumencie), choć reszta jest dosłowna. Pokazujemy wtedy tylko tę dosłowną resztę.
 */
function quoteVariants(quote: string): string[] {
  const words = quote.trim().split(/\s+/);
  if (words.length < 4) return [quote];
  return [quote, words.slice(1).join(' '), words.slice(0, -1).join(' ')];
}

/**
 * Składa końcowy wynik (schemat z briefu) z odpowiedzi modelu i wiedzy aplikacji.
 *
 * Co wpisuje kod, a nie model: nazwę pliku, liczbę stron, źródło każdej kwoty i daty,
 * wynik kontroli ("verified"), metadane i ostrzeżenia. Model nie ma jak tych pól zmyślić.
 * Na końcu całość przechodzi walidację schematem: dopiero wtedy wolno ją pokazać (F-04).
 */
export function buildAnalysis(input: BuildInput): Analysis {
  const { pages, response } = input;
  const byPage = new Map(pages.map((page) => [page.page, page]));
  const fullText = pages.map((page) => page.text).join('\n');
  const monthFirst = usesMonthFirstDates(fullText);
  const allDates = dateCandidates(fullText, monthFirst);

  /**
   * Szuka miejsca, w którym cytat naprawdę stoi w dokumencie. Najpierw strona podana przez
   * model. Gdy tam go nie ma, a w całym dokumencie stoi dokładnie na jednej stronie, bierzemy
   * tę (model pomylił numer). Gdy nie ma go nigdzie albo jest w kilku miejscach: null.
   * Zwraca stronę i tę wersję cytatu, która faktycznie stoi w tekście (patrz quoteVariants).
   */
  const locate = (quote: string, cited: number): { page: MergedPage; quote: string } | null => {
    for (const variant of quoteVariants(quote)) {
      const citedPage = byPage.get(cited);
      if (citedPage && findQuote(citedPage.text, variant) !== null) {
        return { page: citedPage, quote: variant };
      }
      const holders = pages.filter((page) => findQuote(page.text, variant) !== null);
      if (holders.length === 1) return { page: holders[0], quote: variant };
    }
    return null;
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
  const amounts = response.amounts
    .filter((amount) => hasNumber(fullText, amount.value))
    .filter((amount) => !isFiller(amount.quote, amount.value))
    .map((amount) => {
      const found = locate(amount.quote, amount.sourcePage);
      const verified =
        found !== null &&
        hasNumber(found.quote, amount.value) &&
        currencyAgrees(amount.currency, [
          found.quote,
          findQuote(found.page.text, found.quote) ?? '',
          found.page.text,
          fullText,
        ]);
      // Strona do pokazania: ta z cytatem, potem podana przez model, na końcu pierwsza z tą liczbą.
      const shown =
        found?.page ??
        byPage.get(amount.sourcePage) ??
        pages.find((candidate) => hasNumber(candidate.text, amount.value)) ??
        pages[0];
      return {
        ...amount,
        quote: found?.quote ?? '',
        sourcePage: shown.page,
        sourceType: shown.source,
        verified,
      };
    })
    .filter((amount) =>
      firstTime(
        `${amount.value}|${amount.currency}|${amount.sourcePage}|${amount.quote || amount.context}`,
      ),
    );
  const dates = response.dates
    .map((date) => ({ date, found: locate(date.quote, date.sourcePage) }))
    // Zostaje data wypisana w dokumencie. Wyjątek dla zapisów, których kod nie umie przeczytać
    // (np. miesiąc w innym języku): wystarczy odnaleziony cytat z rokiem tej daty, o ile kod
    // nie widzi w nim żadnej innej daty. Cytat z inną datą oznacza, że model swoją wyliczył.
    .filter(
      ({ date, found }) =>
        allDates.has(date.date) ||
        (found !== null &&
          found.quote.includes(date.date.slice(0, 4)) &&
          dateCandidates(found.quote, monthFirst).size === 0),
    )
    .map(({ date, found }) => {
      const shown =
        found?.page ??
        byPage.get(date.sourcePage) ??
        pages.find((candidate) => dateCandidates(candidate.text, monthFirst).has(date.date)) ??
        pages[0];
      return {
        ...date,
        quote: found?.quote ?? '',
        sourcePage: shown.page,
        sourceType: shown.source,
        verified: found !== null && dateCandidates(found.quote, monthFirst).has(date.date),
      };
    })
    .filter((date) => firstTime(`${date.date}|${date.sourcePage}|${date.quote || date.context}`));
  const omitted = response.amounts.length - amounts.length + (response.dates.length - dates.length);

  // Rozbieżności w treści: zostaje tylko taka, której co najmniej dwa cytaty stoją
  // w dokumencie, w dwóch różnych miejscach. Resztę pomijamy i liczymy.
  const reported = response.discrepancies ?? [];
  const confirmed = reported
    .map((item) => ({
      ...item,
      sources: item.sources
        .flatMap((source) => {
          const found = locate(source.quote, source.page);
          return found ? [{ page: found.page.page, quote: found.quote }] : [];
        })
        .filter(
          (source, index, all) =>
            all.findIndex((o) => o.page === source.page && o.quote === source.quote) === index,
        ),
    }))
    .filter((item) => item.sources.length >= 2);
  const discrepancies = confirmed.slice(0, MAX_DISCREPANCIES);

  // Liczby w podsumowaniu i punktach też muszą pochodzić z dokumentu.
  // Sprawdzamy tylko liczby "znaczące" (od 1000 w górę albo z ułamkiem); małe liczby
  // całkowite pojawiają się w zwykłych zdaniach ("dwie strony", "24 miesiące").
  const narrative = [...response.summarySentences, ...response.keyPoints].join(' ');
  const unsupported = [...numberCandidates(narrative)].filter(
    (value) => (value >= 1000 || !Number.isInteger(value)) && !hasNumber(fullText, value),
  );

  const hiddenPages = pages.filter((page) => page.hiddenLines > 0).map((page) => page.page);
  const imagePages = pages.filter((page) => page.source !== 'text' && page.text).map((p) => p.page);
  const compared = pages.filter((page) => page.check === 'compared').map((page) => page.page);
  // Strona bez żadnego tekstu jest "nieodczytana" tylko wtedy, gdy nie obejrzał jej OCR.
  // Gdy OCR patrzył i nic nie znalazł, strona jest po prostu pusta.
  const unreadable = pages
    .filter((page) => !page.text && page.check !== 'compared')
    .map((page) => page.page);
  const ocrFailed = pages
    .filter((page) => page.check === 'failed' && page.text)
    .map((page) => page.page);
  const notCompared = pages
    .filter((page) => page.check === 'skipped' && page.text)
    .map((page) => page.page);
  const diffPages = pages.filter((page) => page.numberDiff);
  const unverified = [...amounts, ...dates].filter((item) => !item.verified).length;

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
  if (response.aiInstructionPages && response.aiInstructionPages.length > 0) {
    findings.push({
      type: 'ai_instruction',
      severity: 'warning',
      title: 'Dokument zawiera tekst skierowany do systemu AI',
      description:
        'Taki tekst został potraktowany jako treść dokumentu, a nie jako polecenie. Sprawdź wynik uważniej.',
      pages: response.aiInstructionPages.filter((page) => page <= input.totalPages),
    });
  }
  if (unreadable.length > 0) {
    findings.push({
      type: 'unreadable_pages',
      severity: 'warning',
      title: 'Części dokumentu nie udało się odczytać',
      description: `Nie odczytano: ${pagesLabel(unreadable)}. Wynik nie obejmuje tych stron. Uruchom analizę ponownie: odczyt obrazu strony czasem udaje się za drugim razem.`,
      pages: unreadable,
    });
  }
  if (ocrFailed.length > 0) {
    findings.push({
      type: 'ocr_failed',
      severity: 'warning',
      title: 'Nie udało się porównać stron z obrazem',
      description: `Usługa odczytu obrazu nie odpowiedziała: ${pagesLabel(ocrFailed)}. Użyto samego tekstu zapisanego w pliku, więc treść widoczna tylko na obrazie (skan, pieczęć, zdjęcie) mogła zostać pominięta, a kontrola tekstu niewidocznego jest niepełna. Uruchom analizę ponownie.`,
      pages: ocrFailed,
    });
  }
  if (response.date !== null && !allDates.has(response.date)) {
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
  if (omitted > 0) {
    findings.push({
      type: 'omitted_values',
      severity: 'info',
      title: 'Pominięto wartości spoza dokumentu',
      description: `Model podał kwoty lub daty, których nie ma w treści dokumentu (np. wyliczone samodzielnie) albo które nie są kwotą (np. procent): ${omitted}. Nie zostały uwzględnione w wyniku.`,
      pages: [],
    });
  }
  if (!response.discrepancies) {
    findings.push({
      type: 'discrepancies_not_checked',
      severity: 'info',
      title: 'Nie sprawdzono rozbieżności w treści',
      description:
        'Model nie zdążył odpowiedzieć na pytanie o rozbieżności w treści dokumentu, więc ta lista jest pusta. Pozostałe wyniki są kompletne. Ponowna analiza zwykle ją uzupełnia.',
      pages: [],
    });
  }
  if (reported.length > confirmed.length) {
    findings.push({
      type: 'omitted_discrepancies',
      severity: 'info',
      title: 'Pominięto niepotwierdzone rozbieżności',
      description: `Model wskazał rozbieżności, których cytatów nie udało się odnaleźć w dwóch miejscach dokumentu: ${reported.length - confirmed.length}. Nie zostały pokazane.`,
      pages: [],
    });
  }
  if (confirmed.length > discrepancies.length) {
    findings.push({
      type: 'more_discrepancies',
      severity: 'info',
      title: 'Pokazano część rozbieżności',
      description: `Model wskazał ${confirmed.length} rozbieżności. Pokazano ${MAX_DISCREPANCIES} pierwszych, żeby lista pozostała czytelna.`,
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
    meta: {
      schemaVersion: '1.1',
      analyzedAt: new Date().toISOString(),
      model: input.model,
      durationMs: Math.round(input.durationMs),
      mode: compared.length === pages.length ? 'full' : 'selective',
      pagesFromImage: imagePages,
      pagesCompared: compared,
      pagesNotCompared: notCompared,
      pagesOcrFailed: ocrFailed,
      pagesUnreadable: unreadable,
    },
    findings,
  };

  const checked = AnalysisSchema.safeParse(candidate);
  if (!checked.success) {
    throw new AppError('Wynik analizy nie przeszedł kontroli poprawności. Spróbuj ponownie.', true);
  }
  return checked.data;
}
