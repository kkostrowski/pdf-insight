import {
  AnalysisSchema,
  type Analysis,
  type Finding,
  type ModelResponse,
} from '../../shared/schema';
import { AppError, type MergedPage } from './types';
import { dateCandidates, hasNumber, numberCandidates } from './verify';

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

  // Kontrola kwot i dat z treścią dokumentu. Trzy możliwe wyniki:
  //  - wartość jest na stronie wskazanej przez model: potwierdzona (verified: true),
  //  - jest w dokumencie, ale na innej stronie: zostaje z oznaczeniem "niepotwierdzona",
  //  - nie ma jej nigdzie w dokumencie: model ją wyliczył albo zmyślił, więc ją pomijamy.
  const allDates = dateCandidates(fullText);
  const amounts = response.amounts
    .filter((amount) => hasNumber(fullText, amount.value))
    .map((amount) => {
      const page = byPage.get(amount.sourcePage);
      return {
        ...amount,
        sourceType: page?.source ?? 'text',
        verified: page ? hasNumber(page.text, amount.value) : false,
      };
    });
  const dates = response.dates
    .filter((date) => allDates.has(date.date))
    .map((date) => {
      const page = byPage.get(date.sourcePage);
      return {
        ...date,
        sourceType: page?.source ?? 'text',
        verified: page ? dateCandidates(page.text).has(date.date) : false,
      };
    });
  const omitted = response.amounts.length - amounts.length + (response.dates.length - dates.length);

  // Liczby w podsumowaniu i punktach też muszą pochodzić z dokumentu.
  // Sprawdzamy tylko liczby "znaczące" (od 1000 w górę albo z ułamkiem); małe liczby
  // całkowite pojawiają się w zwykłych zdaniach ("dwie strony", "24 miesiące").
  const narrative = [...response.summarySentences, ...response.keyPoints].join(' ');
  const unsupported = [...numberCandidates(narrative)].filter(
    (value) => (value >= 1000 || !Number.isInteger(value)) && !hasNumber(fullText, value),
  );

  const hiddenPages = pages.filter((page) => page.hiddenLines > 0).map((page) => page.page);
  const imagePages = pages.filter((page) => page.source !== 'text' && page.text).map((p) => p.page);
  const unreadable = pages.filter((page) => !page.text).map((page) => page.page);
  const notCompared = pages.filter((page) => !page.compared && page.text).map((page) => page.page);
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
      description: `Nie odczytano: ${pagesLabel(unreadable)}. Wynik nie obejmuje tych stron.`,
      pages: unreadable,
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
      description: `Liczba kwot i dat, których nie udało się odnaleźć na wskazanej stronie: ${unverified}. Są oznaczone w tabelach.`,
      pages: [],
    });
  }
  if (omitted > 0) {
    findings.push({
      type: 'omitted_values',
      severity: 'info',
      title: 'Pominięto wartości spoza dokumentu',
      description: `Model podał kwoty lub daty, których nie ma w treści dokumentu (np. wyliczone samodzielnie): ${omitted}. Nie zostały uwzględnione w wyniku.`,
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
    meta: {
      schemaVersion: '1.0',
      analyzedAt: new Date().toISOString(),
      model: input.model,
      durationMs: Math.round(input.durationMs),
      mode: notCompared.length === 0 && unreadable.length === 0 ? 'full' : 'selective',
      pagesFromImage: imagePages,
      pagesCompared: pages.filter((page) => page.compared).map((page) => page.page),
      pagesNotCompared: notCompared,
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
