import { z } from 'zod';
import { CHUNK_CHARS, GLOBAL_CONTEXT_CHARS, SINGLE_CALL_CHARS } from '../../shared/limits';
import {
  CheckSchema,
  ChecksSchema,
  ChunkDescriptionSchema,
  DeadlineSchema,
  DeadlinesSchema,
  DescriptionSchema,
  DISCREPANCY_KINDS,
  NumbersAnswerSchema,
  OverviewSchema,
  type ChunkResponse,
  type Deadline,
  type ModelResponse,
  type PageText,
  type ReportedDiscrepancy,
  type ReportedRelation,
} from '../../shared/schema';
import { HttpError } from './http';
import { llmProvider } from './providers';
import type { ChatMessage } from './providers/types';
import {
  buildDeadlineMessages,
  buildDescriptionMessages,
  buildDiscrepancyMessages,
  buildLanguageFixMessages,
  buildNumbersMessages,
  buildOverviewMessages,
} from './prompt';

/** Ile fragmentów bardzo długiego dokumentu analizujemy naraz (każdy to cztery pytania). */
const CHUNK_CONCURRENCY = 4;

/** Ile pytań o kwoty i daty (po jednym na fragment tekstu) zadajemy naraz. */
const NUMBERS_CONCURRENCY = 3;

/**
 * Jak długo, licząc od zadania pytań, czekamy na odpowiedzi o rozbieżnościach i terminach
 * (zwykle ok. 7 s i ok. 1 s). To dodatek do wymagań briefu, więc nie może opóźnić wyniku
 * ponad limit 30 sekund.
 */
const CONSISTENCY_WAIT_MS = 15_000;

/** Rodzaj pytania do modelu. Służy tylko do pomiaru czasu: nazwa trafia do dziennika serwera. */
export type Question =
  | 'amounts'
  | 'dates'
  | 'description'
  | 'numbers'
  | 'checks'
  | 'deadlines'
  | 'language'
  | 'overview';

/**
 * Funkcja pytająca model; "reasoning" = czy model ma się namyślać, "question" = o co pytamy.
 * Podmieniana w testach na udawaną, żeby nie wołać prawdziwego AI.
 */
export type Ask = (
  messages: ChatMessage[],
  reasoning: boolean,
  question: Question,
) => Promise<string>;

/** Domyślnie pytamy dostawcę wybranego w ustawieniach serwera (folder providers). */
const askProvider: Ask = (messages, reasoning) => llmProvider.completeJson(messages, reasoning);

/**
 * Wyciąga obiekt JSON z odpowiedzi modelu.
 * Modele czasem otaczają JSON blokiem kodu (```json ... ```), dlatego bierzemy
 * wszystko od pierwszej klamry { do ostatniej }.
 */
export function parseJsonObject(content: string): unknown {
  const start = content.indexOf('{');
  const end = content.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('brak obiektu JSON');
  return JSON.parse(content.slice(start, end + 1));
}

/** Zamienia listę błędów walidacji na krótki opis, który odsyłamy modelowi przy ponowieniu. */
function describeIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 8)
    .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('; ');
}

/**
 * Pyta model i sprawdza odpowiedź schematem.
 * Reguła z briefu: po błędnej odpowiedzi dokładnie JEDNA ponowna próba, potem błąd.
 * Przy ponowieniu model dostaje swoją poprzednią odpowiedź i opis tego, co było źle.
 */
export async function askForJson<T>(
  schema: z.ZodType<T>,
  messages: ChatMessage[],
  ask: Ask = askProvider,
  reasoning = true,
  question: Question = 'description',
): Promise<T> {
  let conversation = messages;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const content = await ask(conversation, reasoning, question);
    let problem: string;
    try {
      const parsed = schema.safeParse(parseJsonObject(content));
      if (parsed.success) return parsed.data;
      problem = describeIssues(parsed.error);
    } catch {
      problem = 'the answer was not a valid JSON object';
    }
    conversation = [
      ...messages,
      { role: 'assistant', content },
      {
        role: 'user',
        content: `Your previous answer was rejected by validation: ${problem}. Return the corrected json object only.`,
      },
    ];
  }
  throw new HttpError(
    502,
    'AI_INVALID',
    'Model AI dwukrotnie zwrócił nieprawidłowe dane. Spróbuj ponownie.',
  );
}

/**
 * Tnie tekst jednej strony na części do maxChars znaków, na granicach wierszy.
 * Potrzebne tylko dla nietypowych plików z ogromną ilością tekstu na jednej stronie.
 */
function splitLongPage(page: PageText, maxChars: number): PageText[] {
  const parts: PageText[] = [];
  let rest = page.text;
  while (rest.length > maxChars) {
    const lineEnd = rest.lastIndexOf('\n', maxChars);
    const cut = lineEnd > 0 ? lineEnd : maxChars;
    parts.push({ ...page, text: rest.slice(0, cut) });
    rest = rest.slice(cut);
  }
  return [...parts, { ...page, text: rest }];
}

/**
 * Dzieli strony na fragmenty o łącznej długości do maxChars znaków.
 * Granicą fragmentu jest granica strony, więc zwykła strona nie jest cięta w połowie.
 * Wyjątek: strona dłuższa niż cały fragment jest dzielona na części o tym samym numerze.
 */
export function splitIntoChunks(pages: PageText[], maxChars: number): PageText[][] {
  const chunks: PageText[][] = [];
  let current: PageText[] = [];
  let size = 0;
  for (const page of pages.flatMap((page) => splitLongPage(page, maxChars))) {
    if (current.length > 0 && size + page.text.length > maxChars) {
      chunks.push(current);
      current = [];
      size = 0;
    }
    current.push(page);
    size += page.text.length;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

/**
 * Wykonuje zadanie dla każdego elementu listy, ale najwyżej "limit" zadań naraz.
 * Zamiast wysyłać do modelu wszystkie fragmenty jednocześnie, kilku "pracowników"
 * bierze kolejne fragmenty z listy, aż się skończą. Wyniki wracają w kolejności listy.
 */
export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  task: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** Usuwa powtórzenia z listy tekstów, nie zwracając uwagi na wielkość liter. */
function uniqueTexts(items: string[]): string[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = item.trim().toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Łączy wyniki fragmentów w jedną listę podmiotów, kwot, dat i rozbieżności.
 * Robi to kod, a nie model: scalanie list to zadanie mechaniczne, w którym model
 * mógłby coś zgubić albo dopisać.
 * Kwot i dat nie odsiewamy: fragmenty obejmują różne strony, więc ta sama kwota w dwóch
 * wpisach to dwa różne miejsca dokumentu (np. dwa etapy w tej samej cenie).
 * Dokładne powtórzenia (ten sam cytat na tej samej stronie) usuwa potem przeglądarka.
 */
export function mergeChunks(
  chunks: ChunkResponse[],
): Pick<
  ModelResponse,
  | 'entities'
  | 'amounts'
  | 'dates'
  | 'incompleteItems'
  | 'discrepancies'
  | 'relations'
  | 'deadlines'
  | 'consistency'
  | 'aiInstructionPages'
> {
  const checks = chunks.flatMap((chunk) => (chunk.consistency ? [chunk.consistency] : []));
  const sum = (pick: (check: (typeof checks)[number]) => number) =>
    checks.reduce((total, check) => total + pick(check), 0);
  return {
    entities: {
      organizations: uniqueTexts(chunks.flatMap((chunk) => chunk.entities.organizations)),
      people: uniqueTexts(chunks.flatMap((chunk) => chunk.entities.people)),
    },
    amounts: chunks.flatMap((chunk) => chunk.amounts),
    dates: chunks.flatMap((chunk) => chunk.dates),
    incompleteItems: chunks.reduce((total, chunk) => total + (chunk.incompleteItems ?? 0), 0),
    // Gdy żaden fragment nie dostał odpowiedzi o rozbieżnościach, lista jest "niesprawdzona".
    discrepancies: chunks.some((chunk) => chunk.discrepancies)
      ? chunks.flatMap((chunk) => chunk.discrepancies ?? [])
      : null,
    relations: chunks.flatMap((chunk) => chunk.relations ?? []),
    deadlines: chunks.some((chunk) => chunk.deadlines)
      ? chunks.flatMap((chunk) => chunk.deadlines ?? [])
      : null,
    // Każdy fragment był sprawdzany osobno: sumujemy, ile pytań doczekało się odpowiedzi.
    consistency: {
      parts: chunks.length,
      pairsAnswered: sum((check) => check.pairsAnswered),
      deadlinesAnswered: sum((check) => check.deadlinesAnswered),
      timedOut: checks.some((check) => check.timedOut),
      pairs: sum((check) => check.pairs),
      incompletePairs: sum((check) => check.incompletePairs ?? 0),
    },
    aiInstructionPages: [...new Set(chunks.flatMap((chunk) => chunk.aiInstructionPages ?? []))],
  };
}

/**
 * Wybiera rozbieżności z listy par porównanych przez model.
 * Odpadają pary niepełne (bez strony albo cytatu), pary ocenione jako zgodne ("same")
 * i pary dotyczące różnych rzeczy.
 */
export function toDiscrepancies(checks: unknown[]): ReportedDiscrepancy[] {
  return checks.flatMap((entry) => {
    const parsed = CheckSchema.safeParse(entry);
    if (!parsed.success) return [];
    const item = parsed.data;
    const kind = DISCREPANCY_KINDS.find((known) => known === item.relation);
    // Opis jest obowiązkowy w wyniku. Gdy model go pominął, zostaje nazwa porównywanej rzeczy.
    const subject = item.subject?.trim() || null;
    const description = item.description?.trim() || subject;
    const sources = [
      { page: item.firstPage, quote: item.firstQuote },
      { page: item.secondPage, quote: item.secondQuote },
    ];
    return kind && description ? [{ kind, subject, description, sources }] : [];
  });
}

/**
 * Wybiera z tych samych par zwykłe powiązania: dwa miejsca, o których model napisał, że
 * mówią to samo ("same"). To nie jest rozbieżność, więc nie trafia do licznika. Przeglądarka
 * i tak sprawdza potem, czy oba cytaty stoją w dokumencie i podają tę samą wartość.
 */
export function toRelations(checks: unknown[]): ReportedRelation[] {
  return checks.flatMap((entry) => {
    const parsed = CheckSchema.safeParse(entry);
    if (!parsed.success || parsed.data.relation !== 'same') return [];
    const item = parsed.data;
    const subject = item.subject?.trim();
    // Bez nazwy wspólnej sprawy nie wiadomo, co łączy oba zapisy: takiej pary nie pokazujemy.
    if (!subject) return [];
    return [
      {
        subject,
        sources: [
          { page: item.firstPage, quote: item.firstQuote },
          { page: item.secondPage, quote: item.secondQuote },
        ],
      },
    ];
  });
}

/** Zostawia z listy terminów tylko pozycje kompletne (wszystkie strony, cytaty i daty). */
export function toDeadlines(items: unknown[]): Deadline[] {
  return items.flatMap((entry) => {
    const parsed = DeadlineSchema.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  });
}

/**
 * Wariant próbny (przełącznik SPLIT_NUMBERS=1): zamiast jednego pytania o kwoty i daty zadaje
 * dwa równoległe, osobno o kwoty i osobno o daty. Oba dostają ten sam pełny tekst. Krótsza
 * odpowiedź przychodzi szybciej, a najdłuższe pytanie decyduje o czasie całej analizy.
 * Każda odpowiedź przechodzi tę samą kontrolę kształtu co wspólna (brakująca lista jest pusta),
 * a po błędzie formatu ponawiane jest tylko to jedno pytanie. Wynik ma kształt wspólnej odpowiedzi.
 */
async function splitNumbers(part: PageText[], ask: Ask) {
  const amountsSchema = z.preprocess(
    (v) => (typeof v === 'object' && v ? { ...v, dates: [] } : v),
    NumbersAnswerSchema,
  );
  const datesSchema = z.preprocess(
    (v) => (typeof v === 'object' && v ? { ...v, amounts: [] } : v),
    NumbersAnswerSchema,
  );
  const [a, d] = await Promise.all([
    askForJson(amountsSchema, buildNumbersMessages(part, 'amounts'), ask, false, 'amounts'),
    askForJson(datesSchema, buildNumbersMessages(part, 'dates'), ask, false, 'dates'),
  ]);
  return {
    ...a,
    dates: d.dates,
    language:
      a.language && d.language && a.language !== d.language
        ? 'mismatch'
        : (a.language ?? d.language),
    incompleteItems: (a.incompleteItems ?? 0) + (d.incompleteItems ?? 0),
    aiInstructionPages: [...(a.aiInstructionPages ?? []), ...(d.aiInstructionPages ?? [])],
  };
}

/**
 * Analizuje tekst "pages" (cały dokument albo fragment bardzo długiego) pytaniami zadanymi
 * równocześnie:
 *  - opis dokumentu: z namysłem tylko dla krótkiego dokumentu (streszczenie i lista osób
 *    na tym zyskują, "think" = true). Na długim tekście namysł trwał w pomiarach 7–19 s
 *    zamiast 3–5 s i sam zabierał połowę limitu 30 s, więc długi dokument opisujemy bez niego.
 *    Fragment bardzo długiego dokumentu też, bo namysł dostaje dopiero końcowe podsumowanie,
 *  - rozbieżności w treści, bez namysłu, ale z krótkim sprawdzeniem zapisanym przy każdej parze,
 *  - terminy podane regułą i datą, bez namysłu (model wskazuje fragmenty, liczy przeglądarka),
 *  - kwoty i daty, bez namysłu, z obowiązkowym cytatem: po jednym pytaniu na każdą część
 *    z listy "numberParts".
 *
 * Trzy pierwsze pytania widzą cały tekst "pages", więc model może zestawić zapis z początku
 * z zapisem z końca. Kwoty i daty wypisuje się dokładniej z krótszego tekstu, dlatego to
 * pytanie dostaje tekst w częściach (krótki dokument to jedna część). Zmierzone na 60 stronach:
 * taki podział znalazł wszystkie cztery odległe sprzeczności, komplet dat i kwot,
 * a sprawdzanie fragmentami nie znalazło żadnej z tych sprzeczności.
 * Czeka się na najdłuższą odpowiedź, a nie na sumę.
 */
async function analyzePart<D extends { language: string; aiInstructionPages?: number[] }>(
  pages: PageText[],
  numberParts: PageText[][],
  descriptionSchema: z.ZodType<D>,
  fragment: boolean,
  think: boolean,
  ask: Ask,
) {
  // Pytania o rozbieżności i terminy to dodatek: błąd albo spóźnienie żadnego z nich nie może
  // zepsuć analizy. Zamiast odpowiedzi dostajemy wtedy 'failed' albo 'timeout'.
  const tooLate = new Promise<'timeout'>((resolve) =>
    setTimeout(resolve, CONSISTENCY_WAIT_MS, 'timeout'),
  );
  const pairsAnswer = askForJson(
    ChecksSchema,
    buildDiscrepancyMessages(pages),
    ask,
    false,
    'checks',
  )
    .then((answer) => answer.checks)
    .catch(() => 'failed' as const);
  const deadlinesAnswer = askForJson(
    DeadlinesSchema,
    buildDeadlineMessages(pages),
    ask,
    false,
    'deadlines',
  )
    .then((answer) => toDeadlines(answer.deadlines))
    .catch(() => 'failed' as const);
  const [description, firstNumbers] = await Promise.all([
    askForJson(
      descriptionSchema,
      buildDescriptionMessages(pages, fragment),
      ask,
      think,
      'description',
    ),
    mapLimit(numberParts, NUMBERS_CONCURRENCY, (part) =>
      process.env.SPLIT_NUMBERS === '1' && numberParts.length === 1 && !fragment
        ? splitNumbers(part, ask)
        : askForJson(NumbersAnswerSchema, buildNumbersMessages(part), ask, false, 'numbers'),
    ),
  ]);
  // Pytanie o liczby samo ustala język dokumentu. Gdy wyszedł mu inny niż pytaniu o opis
  // (które widzi cały dokument i rozstrzyga), prosimy raz o przepisanie opisów kwot i dat w tym języku.
  // W zwykłym przebiegu języki są zgodne i to dopytanie się nie odbywa.
  const numbers = await mapLimit(
    firstNumbers.map((answer, index) => ({ answer, part: numberParts[index] })),
    NUMBERS_CONCURRENCY,
    ({ answer, part }) =>
      answer.language && answer.language !== description.language
        ? askForJson(
            NumbersAnswerSchema,
            buildLanguageFixMessages(part, JSON.stringify(answer), description.language),
            ask,
            false,
            'language',
          )
        : Promise.resolve(answer),
  );
  const pairs = await Promise.race([pairsAnswer, tooLate]);
  const deadlines = await Promise.race([deadlinesAnswer, tooLate]);
  // Para bez cytatu albo strony nie nadaje się do sprawdzenia: model w istocie jej nie porównał.
  const complete = Array.isArray(pairs)
    ? pairs.filter((pair) => CheckSchema.safeParse(pair).success).length
    : 0;
  return {
    ...description,
    // Kwot i dat z kolejnych części nie odsiewamy: części obejmują różne strony, więc ta sama
    // kwota w dwóch wpisach to dwa różne miejsca dokumentu.
    amounts: numbers.flatMap((answer) => answer.amounts),
    dates: numbers.flatMap((answer) => answer.dates),
    incompleteItems: numbers.reduce((total, answer) => total + (answer.incompleteItems ?? 0), 0),
    discrepancies: Array.isArray(pairs) ? toDiscrepancies(pairs) : null,
    relations: Array.isArray(pairs) ? toRelations(pairs) : [],
    deadlines: Array.isArray(deadlines) ? deadlines : null,
    consistency: {
      parts: 1,
      pairsAnswered: Array.isArray(pairs) ? 1 : 0,
      deadlinesAnswered: Array.isArray(deadlines) ? 1 : 0,
      timedOut: pairs === 'timeout' || deadlines === 'timeout',
      pairs: complete,
      incompletePairs: Array.isArray(pairs) ? pairs.length - complete : 0,
    },
    // Tekst skierowany do AI mogło zauważyć każde z pytań: łączymy listy stron.
    aiInstructionPages: [
      ...new Set([description, ...numbers].flatMap((answer) => answer.aiInstructionPages ?? [])),
    ],
  };
}

/**
 * Analizuje dokument. Są trzy drogi, zależnie od ilości tekstu:
 *  - krótki: jedna runda czterech pytań o cały tekst,
 *  - dłuższy, ale mieszczący się w jednym pytaniu (GLOBAL_CONTEXT_CHARS): opis, rozbieżności
 *    i terminy o całym tekście, a kwoty i daty równolegle w częściach,
 *  - bardzo długi (F-08): każdy fragment analizowany osobno, listy scalane w kodzie i jedno
 *    końcowe pytanie o podsumowanie całości. Tu spójność jest sprawdzana tylko wewnątrz
 *    fragmentów, a wynik mówi o tym wprost (kontrola częściowa). Tekstu nigdy nie ucinamy po cichu.
 */
export async function analyzePages(
  pages: PageText[],
  ask: Ask = askProvider,
): Promise<{ result: ModelResponse; chunks: number }> {
  const totalChars = pages.reduce((sum, page) => sum + page.text.length, 0);
  if (totalChars <= SINGLE_CALL_CHARS) {
    return {
      result: await analyzePart(pages, [pages], DescriptionSchema, false, true, ask),
      chunks: 1,
    };
  }

  const chunks = splitIntoChunks(pages, CHUNK_CHARS);
  if (totalChars <= GLOBAL_CONTEXT_CHARS) {
    const result = await analyzePart(pages, chunks, DescriptionSchema, false, false, ask);
    return { result, chunks: chunks.length };
  }

  const partial: ChunkResponse[] = await mapLimit(chunks, CHUNK_CONCURRENCY, (chunk) =>
    analyzePart(chunk, [chunk], ChunkDescriptionSchema, true, false, ask),
  );
  // Do końcowego kroku idą tylko streszczenia fragmentów, bez długich list kwot i dat.
  const overview = await askForJson(
    OverviewSchema,
    buildOverviewMessages(
      partial.map(({ language, type, title, date, summarySentences, keyPoints, keywords }) => ({
        language,
        type,
        title,
        date,
        summarySentences,
        keyPoints,
        keywords,
      })),
    ),
    ask,
    true,
    'overview',
  );
  return { result: { ...overview, ...mergeChunks(partial) }, chunks: chunks.length };
}
