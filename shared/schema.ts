import { z } from 'zod';
import { MAX_PAGES, OCR_REQUEST_MAX_PAGES } from './limits';

// Ten plik to "umowa" o kształcie danych. Zod sprawdza w trakcie działania programu,
// czy dane (np. odpowiedź modelu AI) mają dokładnie taki kształt, jakiego oczekujemy.
// Z tych samych definicji TypeScript wylicza typy, więc nie ma dwóch kopii do pilnowania.

/** Typy dokumentu dozwolone w briefie (zamknięta lista). */
export const DOCUMENT_TYPES = ['faktura', 'umowa', 'oferta', 'raport', 'inne'] as const;

/** Wszystkie dwuliterowe kody języków ISO 639-1. */
const LANGUAGE_CODES = new Set(
  (
    'aa ab ae af ak am an ar as av ay az ba be bg bh bi bm bn bo br bs ca ce ch co cr cs cu cv cy ' +
    'da de dv dz ee el en eo es et eu fa ff fi fj fo fr fy ga gd gl gn gu gv ha he hi ho hr ht hu ' +
    'hy hz ia id ie ig ii ik io is it iu ja jv ka kg ki kj kk kl km kn ko kr ks ku kv kw ky la lb ' +
    'lg li ln lo lt lu lv mg mh mi mk ml mn mr ms mt my na nb nd ne ng nl nn no nr nv ny oc oj om ' +
    'or os pa pi pl ps pt qu rm rn ro ru rw sa sc sd se sg si sk sl sm sn so sq sr ss st su sv sw ' +
    'ta te tg th ti tk tl tn to tr ts tt tw ty ug uk ur uz ve vi vo wa wo xh yi yo za zh zu'
  ).split(' '),
);

/** Kody walut ISO 4217. Listę podaje samo środowisko (przeglądarka lub Node). */
const CURRENCY_CODES = new Set(Intl.supportedValuesOf('currency'));

/** Sprawdza, czy tekst to istniejący kod języka, np. "pl". */
export function isLanguageCode(value: string): boolean {
  return LANGUAGE_CODES.has(value);
}

/** Sprawdza, czy tekst to istniejący kod waluty, np. "PLN". */
export function isCurrencyCode(value: string): boolean {
  return CURRENCY_CODES.has(value);
}

/**
 * Sprawdza, czy tekst to prawdziwa data w formacie RRRR-MM-DD.
 * Sam wzorzec nie wystarczy: "2026-02-31" pasuje do wzorca, a taki dzień nie istnieje.
 * Dlatego budujemy datę i patrzymy, czy rok, miesiąc i dzień zostały te same.
 */
export function isRealDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

// ── Małe klocki, z których składamy większe schematy ─────────────────────────

/** Niepusty tekst (po obcięciu spacji z brzegów). */
const text = z.string().trim().min(1);
const isoDate = z
  .string()
  .refine(isRealDate, { message: 'data musi istnieć i mieć format RRRR-MM-DD' });
const language = z.string().refine(isLanguageCode, { message: 'nieznany kod języka ISO 639-1' });
const currency = z.string().refine(isCurrencyCode, { message: 'nieznany kod waluty ISO 4217' });
const pageNumber = z.number().int().min(1);
const documentType = z.enum(DOCUMENT_TYPES);
const entities = z.object({ organizations: z.array(text), people: z.array(text) });

/**
 * Rodzaje rozbieżności w treści dokumentu:
 *  - conflict: dwa miejsca podają różne wartości tej samej rzeczy,
 *  - amendment: późniejsza część (aneks, korekta) zmienia wcześniejszy zapis,
 *  - approximation: wartość przybliżona w jednym miejscu i dokładna w innym,
 *  - reading_error: różnica wygląda na błąd odczytu skanu, a nie na treść dokumentu.
 */
export const DISCREPANCY_KINDS = [
  'conflict',
  'amendment',
  'approximation',
  'reading_error',
] as const;

/** Miejsce w dokumencie: numer strony i dosłowny cytat. */
const source = z.object({ page: pageNumber, quote: z.string() });

/** Rozbieżność w postaci podanej przez model: rodzaj, czego dotyczy, opis i dwa miejsca. */
const discrepancy = z.object({
  kind: z.enum(DISCREPANCY_KINDS),
  subject: z.string().nullish(),
  description: text,
  sources: z.array(source),
});

/**
 * Zwykłe powiązanie w postaci podanej przez model: dwa miejsca dokumentu, które mówią
 * to samo o tej samej sprawie. To nie jest rozbieżność.
 */
const relation = z.object({ subject: text, sources: z.array(source) });

/** Jednostki okresu w regule terminu. Dni roboczych aplikacja nie przelicza (nie zna świąt). */
export const DEADLINE_UNITS = ['day', 'business_day', 'week', 'month', 'year'] as const;

/**
 * Termin podany w dokumencie dwa razy: regułą ("14 dni od podpisania") i datą.
 * Model wskazuje trzy miejsca (regułę, datę zdarzenia początkowego, datę podaną wprost),
 * a aplikacja sama liczy termin z reguły i porównuje go z datą.
 */
export const DeadlineSchema = z.object({
  ruleQuote: z.string(),
  rulePage: pageNumber,
  amount: z.number().int().min(1).max(10_000),
  unit: z.enum(DEADLINE_UNITS),
  startEvent: z.string().nullish(),
  startDate: isoDate,
  startQuote: z.string(),
  startPage: pageNumber,
  statedDate: isoDate,
  statedQuote: z.string(),
  statedPage: pageNumber,
});

/** Odpowiedź na czwarte pytanie: lista terminów; każdy sprawdzamy osobno, jak pary wyżej. */
export const DeadlinesSchema = z.object({ deadlines: z.array(z.unknown()) });

/** Skąd pochodzi treść strony: z tekstu PDF, z obrazu (OCR) albo z obu. */
export const PageSourceSchema = z.enum(['text', 'image', 'mixed']);

/** Treść strony w wyniku: jak wyżej albo "none", gdy na stronie nie odczytano żadnego tekstu. */
export const PageContentSchema = z.enum(['text', 'image', 'mixed', 'none']);

/**
 * Wynik porównania strony z jej obrazem (OCR):
 *  - compared: są oba odczyty i zostały połączone,
 *  - empty: plik nie ma tu tekstu, OCR nic nie znalazł, a obraz strony jest pusty,
 *  - unconfirmed: OCR nie zwrócił treści, choć na stronie coś widać albo plik ma tu tekst,
 *  - incomplete: odpowiedź OCR została ucięta,
 *  - failed: usługa OCR zawiodła,
 *  - skipped: strony nie wysłano do OCR. Występuje tylko w wynikach zapisanych w historii
 *    przez starszą wersję, która miała limit stron; obecnie każda strona idzie do OCR.
 * Tylko dwa pierwsze oznaczają, że strona została sprawdzona.
 */
export const PAGE_CHECKS = [
  'compared',
  'empty',
  'unconfirmed',
  'incomplete',
  'failed',
  'skipped',
] as const;
export const PageCheckSchema = z.enum(PAGE_CHECKS);

// ── Odpowiedź modelu AI ───────────────────────────────────────────────────────
// Model dostaje równolegle osobne pytania: o opis dokumentu, o liczby (kwoty, daty)
// i o rozbieżności w treści. Zmierzone: tak jest kilka razy szybciej niż jednym pytaniem,
// a przy liczbach obowiązkowy cytat ("quote") usuwa pomyłki, które model robił bez niego.

/**
 * Odpowiedź na pierwsze pytanie: opis dokumentu.
 * Podsumowanie to tablica zdań, a nie jeden tekst: liczbę zdań (3–5) sprawdzamy wtedy
 * liczbą elementów. Liczenie po kropkach myliłoby się na "sp. z o.o." i "r.".
 */
export const DescriptionSchema = z.object({
  language,
  type: documentType,
  title: text.nullable(),
  date: isoDate.nullable(),
  summarySentences: z.array(text).min(3).max(5),
  keyPoints: z.array(text).min(3).max(7),
  entities,
  keywords: z.array(text),
  // Strony, na których model zauważył tekst próbujący wydawać polecenia systemowi AI.
  aiInstructionPages: z.array(pageNumber).optional(),
});

/**
 * Lista pozycji, z której przed sprawdzeniem wypadają pozycje z pustym polem (null).
 * Model wpisuje null, gdy sam widzi, że w cytacie nie ma liczby (np. "30% wynagrodzenia").
 * Taka pozycja nic nie wnosi, a bez tego odsiania cała odpowiedź byłaby odrzucana
 * i pytanie trzeba by powtarzać, co podwaja czas analizy.
 */
function listWithoutEmpty<T extends z.ZodType>(item: T) {
  return z.preprocess(
    (list) => (Array.isArray(list) ? list.filter((entry) => !hasEmptyField(entry)) : list),
    z.array(item),
  );
}

/** Czy pozycja listy ma puste pole (null). */
function hasEmptyField(entry: unknown): boolean {
  return typeof entry === 'object' && entry !== null && Object.values(entry).includes(null);
}

/**
 * Odpowiedź na drugie pytanie: kwoty i daty.
 * "quote" to dosłowny fragment dokumentu, z którego model wziął wartość.
 */
export const NumbersSchema = z.object({
  // Język dokumentu, który model ma ustalić, zanim zacznie pisać opisy kwot i dat.
  language: language.optional(),
  amounts: listWithoutEmpty(
    z.object({
      quote: z.string(),
      value: z.number(),
      currency,
      context: text,
      sourcePage: pageNumber,
    }),
  ),
  dates: listWithoutEmpty(
    z.object({ quote: z.string(), date: isoDate, context: text, sourcePage: pageNumber }),
  ),
  aiInstructionPages: z.array(pageNumber).optional(),
  // Ile pozycji z pustym polem odsiano (patrz listWithoutEmpty). Liczy aplikacja, nie model.
  incompleteItems: z.number().int().min(0).optional(),
});

/**
 * Ta sama odpowiedź, ale z policzeniem odsianych pozycji, zanim znikną: dzięki temu wynik
 * mówi wprost, ile pozycji model podał bez wartości. Tego schematu używa serwer.
 */
export const NumbersAnswerSchema = z.preprocess((answer) => {
  if (typeof answer !== 'object' || answer === null) return answer;
  const lists = [(answer as { amounts?: unknown }).amounts, (answer as { dates?: unknown }).dates];
  const incompleteItems = lists
    .flatMap((list) => (Array.isArray(list) ? list : []))
    .filter(hasEmptyField).length;
  return { ...answer, incompleteItems };
}, NumbersSchema);

/**
 * Jedna para fragmentów porównana przez model w trzecim pytaniu (o rozbieżności).
 * Model najpierw zapisuje krótkie sprawdzenie ("check"), a dopiero potem ocenę ("relation").
 * Dzięki temu ma gdzie policzyć termin albo elementy listy bez osobnego, wolnego trybu
 * namysłu. Większość par dostaje ocenę "same" (zgodne); rozbieżnością jest tylko para
 * z oceną z listy DISCREPANCY_KINDS.
 * Pola są płaskie (bez obiektów w obiektach): przy zagnieżdżonych model co jakiś czas
 * dopisywał zbędną klamrę i cała odpowiedź przestawała być poprawnym JSON-em.
 */
export const CheckSchema = z.object({
  subject: z.string().nullish(),
  firstPage: pageNumber,
  firstQuote: z.string(),
  secondPage: pageNumber,
  secondQuote: z.string(),
  check: z.string().nullish(),
  relation: z.string(),
  description: z.string().nullish(),
});

/**
 * Odpowiedź na trzecie pytanie: lista porównanych par.
 * Pary sprawdzamy pojedynczo (CheckSchema) i niepełną pomijamy, zamiast odrzucać całą
 * odpowiedź: jedna para bez cytatu nie jest powodem, żeby pytać model drugi raz.
 */
export const ChecksSchema = z.object({ checks: z.array(z.unknown()) });

/** Pełny wynik modelu: odpowiedzi na wszystkie pytania złożone w jeden obiekt. */
export const ModelResponseSchema = z.object({
  ...NumbersSchema.shape,
  // Opis idzie drugi: jego "language" (ustalony z namysłem) jest językiem całego wyniku.
  ...DescriptionSchema.shape,
  // Rozbieżności wybrane z odpowiedzi na trzecie pytanie. Brak pola albo null oznacza,
  // że tego pytania nie udało się zadać: wtedy lista jest "niesprawdzona", a nie "pusta".
  discrepancies: z.array(discrepancy).nullable().optional(),
  // Pary z tego samego pytania ocenione jako zgodne: ten sam zapis w dwóch miejscach.
  relations: z.array(relation).optional(),
  // Terminy podane regułą i datą (czwarte pytanie). null: pytania nie udało się zadać.
  deadlines: z.array(DeadlineSchema).nullable().optional(),
  // Przebieg obu dodatkowych pytań: w ilu częściach dokumentu je zadano, na ile model
  // odpowiedział, czy któreś nie zdążyło i ile par zapisów porównał.
  consistency: z
    .object({
      parts: z.number().int().min(1),
      pairsAnswered: z.number().int().min(0),
      deadlinesAnswered: z.number().int().min(0),
      timedOut: z.boolean(),
      pairs: z.number().int().min(0),
      // Pary, w których model pominął cytat albo stronę: nie da się ich sprawdzić.
      incompletePairs: z.number().int().min(0).optional(),
    })
    .optional(),
});

/** Opis jednego fragmentu długiego dokumentu: podsumowanie może być krótsze. */
export const ChunkDescriptionSchema = DescriptionSchema.extend({
  summarySentences: z.array(text).min(1).max(5),
  keyPoints: z.array(text).max(7),
});

/** Końcowe podsumowanie długiego dokumentu, pisane na podstawie wyników fragmentów. */
export const OverviewSchema = DescriptionSchema.pick({
  language: true,
  type: true,
  title: true,
  date: true,
  summarySentences: true,
  keyPoints: true,
  keywords: true,
});

// ── Końcowy wynik (to, co widzi użytkownik i co trafia do pliku .json) ───────

/** Jedno ostrzeżenie lub informacja o przebiegu analizy. */
export const FindingSchema = z.object({
  type: text,
  severity: z.enum(['info', 'warning']),
  title: text,
  description: text,
  pages: z.array(pageNumber),
});

/**
 * Pola dopisywane przez aplikację do każdej kwoty i daty:
 *  - id: krótki identyfikator ("a3", "d7"), na który powołują się rozbieżności,
 *  - quote: dosłowny fragment dokumentu z tą wartością; pusty, gdy cytatu modelu nie odnaleziono,
 *  - verified: czy cytat stoi na stronie i zawiera tę wartość (kwota: także walutę).
 *    Dotyczy samej wartości i miejsca, nie opisu,
 *  - contextIssue: wątpliwość co do opisu ("context"), gdy wymienia on liczbę, datę albo
 *    podstawę (netto/brutto), której dokument nie podaje przy tej wartości. null: nie znaleziono.
 */
const evidence = {
  id: z.string().default(''),
  quote: z.string(),
  sourcePage: pageNumber,
  sourceType: PageSourceSchema,
  verified: z.boolean(),
  contextIssue: z.string().nullable().default(null),
};

/** Wszystkie rodzaje rozbieżności w wyniku: te od modelu i "deadline", który wylicza aplikacja. */
export const RESULT_KINDS = [...DISCREPANCY_KINDS, 'deadline'] as const;

/**
 * Schemat z briefu. Wszystkie wymagane pola mają nazwy i typy z briefu.
 * Dodane pola (brief na to pozwala): id, quote, sourcePage, sourceType, verified i contextIssue
 * przy kwotach i datach, lista discrepancies oraz obiekty meta i findings.
 * Pola dodane później mają wartość domyślną, żeby dało się otworzyć starsze wyniki z historii.
 */
export const AnalysisSchema = z.object({
  // Lokalny indeks widocznych wzmianek. Opcjonalny dla starszych zapisów historii.
  references: z
    .array(
      z.object({
        id: text,
        kind: z.enum(['person', 'organization', 'NIP', 'KRS', 'REGON', 'address', 'amount']),
        label: text,
        sources: z
          .array(
            z.object({
              page: pageNumber,
              quote: text,
              occurrence: z.number().int().nonnegative(),
              match: z.enum(['literal', 'variant', 'initial', 'currencyHeader']),
              excerpt: text.optional(),
            }),
          )
          .min(1),
        value: z.number().optional(),
        currency: currency.optional(),
      }),
    )
    .optional(),
  referencesLimited: z.boolean().optional(),
  amountLinks: z
    .array(
      z.object({ kind: z.enum(['stage', 'netVatGross']), ids: z.array(text).min(2), label: text }),
    )
    .optional(),
  document: z.object({
    fileName: text,
    pages: pageNumber,
    language,
    type: documentType,
    title: text.nullable(),
    date: isoDate.nullable(),
  }),
  summary: text,
  keyPoints: z.array(text).min(3).max(7),
  entities,
  amounts: z.array(z.object({ value: z.number(), currency, context: text, ...evidence })),
  dates: z.array(z.object({ date: isoDate, context: text, ...evidence })),
  keywords: z.array(text),
  // Rozbieżności w treści dokumentu. Każda ma co najmniej dwa niezależne miejsca odnalezione
  // na stronach. W pliku JSON są wszystkie; ekran pokazuje najpierw najważniejsze.
  discrepancies: z
    .array(
      z.object({
        id: z.string().default(''),
        kind: z.enum(RESULT_KINDS),
        // high: sprzeczność albo niezgodny termin, medium: przybliżenie lub możliwy błąd odczytu,
        // info: zmiana warunków (np. aneks), która nie jest błędem.
        severity: z.enum(['high', 'medium', 'info']).default('info'),
        // Aplikacja niczego nie rozstrzyga: pozycja jest do sprawdzenia albo tylko informacją.
        status: z.enum(['needs_review', 'information']).default('needs_review'),
        // Pewność to co innego niż waga. confirmed: różnicę wyliczyła aplikacja przy jawnych
        // założeniach (termin). possible: wskazał ją model, cytaty są odnalezione, ale tego,
        // czy oba dotyczą tej samej sprawy, aplikacja nie umie sprawdzić. null: zwykłe
        // powiązanie zapisów (np. aneks zmienia stawkę), które nie jest błędem.
        certainty: z.enum(['confirmed', 'possible']).nullable().default(null),
        subject: z.string().nullable().default(null),
        description: text,
        sources: z.array(source).min(2),
        // Identyfikatory kwot i dat, których cytaty leżą w tych samych miejscach dokumentu.
        related: z.array(z.string()).default([]),
        // Wyliczenie aplikacji (tylko "deadline"): wynik, podstawa i założenia.
        // To nie jest treść dokumentu, dlatego nie trafia na listę dat.
        calculation: z
          .object({ result: isoDate, basis: text, assumptions: text })
          .nullable()
          .default(null),
      }),
    )
    .default([]),
  // Zwykłe powiązania: ten sam zapis podany w dwóch miejscach dokumentu (np. w umowie
  // i w załączniku). To nie są rozbieżności i nie wchodzą do ich licznika. Każde ma wspólny
  // przedmiot nazwany przez model, dwa cytaty odnalezione w dwóch różnych miejscach
  // i wartość, która w obu cytatach jest ta sama.
  relations: z
    .array(
      z.object({
        id: z.string(),
        subject: text,
        sources: z.array(source).min(2),
        // Identyfikatory kwot i dat, których cytaty leżą w tych samych miejscach dokumentu.
        related: z.array(z.string()).default([]),
      }),
    )
    .default([]),
  meta: z.object({
    schemaVersion: text,
    analyzedAt: text,
    model: text,
    durationMs: z.number().min(0),
    // "full" = każda strona porównana z obrazem, "selective" = tylko część stron.
    mode: z.enum(['full', 'selective']),
    pagesFromImage: z.array(pageNumber),
    pagesCompared: z.array(pageNumber),
    pagesNotCompared: z.array(pageNumber),
    // Strony, dla których usługa OCR zawiodła (porównanie z obrazem się nie odbyło).
    pagesOcrFailed: z.array(pageNumber).default([]),
    pagesUnreadable: z.array(pageNumber),
    // Stan każdej strony z osobna: skąd jest jej treść i jak skończyło się porównanie z obrazem.
    // Pusta lista w starszych wynikach z historii.
    pageChecks: z
      .array(z.object({ page: pageNumber, source: PageContentSchema, check: PageCheckSchema }))
      .default([]),
    // Zakres kontroli spójności: completed = oba pytania o całym dokumencie, partial = część
    // (np. długi dokument sprawdzany fragmentami), timeout = model nie zdążył, skipped = błąd.
    // Pusta lista rozbieżności przy statusie innym niż completed nie znaczy "brak rozbieżności".
    consistencyCheck: z
      .object({
        status: z.enum(['completed', 'partial', 'skipped', 'timeout']),
        parts: z.number().int().min(1),
        pairsCompared: z.number().int().min(0),
        pairsIncomplete: z.number().int().min(0).default(0),
        deadlinesCompared: z.number().int().min(0),
        rejected: z.number().int().min(0),
      })
      .optional(),
    // Pomiar czasu etapów w milisekundach, bez żadnej treści dokumentu:
    //  - read: odczyt tekstu z pliku, render: rysowanie stron (trwa równolegle z OCR),
    //  - ocr: od wysłania pierwszej paczki stron do odebrania ostatniej odpowiedzi,
    //  - analysis: pytania do modelu, verify: kontrola cytatów i schematu w przeglądarce,
    //  - ocrQueue i ocrService: z serwera, najdłuższe czekanie paczki na wolne miejsce
    //    i najdłuższa rozmowa z usługą OCR; questions: czas każdego pytania do modelu.
    timings: z
      .object({
        read: z.number().min(0),
        render: z.number().min(0),
        ocr: z.number().min(0),
        analysis: z.number().min(0),
        verify: z.number().min(0),
        ocrQueue: z.number().min(0).optional(),
        ocrService: z.number().min(0).optional(),
        questions: z.array(z.object({ question: z.string(), ms: z.number().min(0) })).optional(),
      })
      .optional(),
    // Ile pozycji od modelu nie weszło do wyniku i dlaczego. Powtórzenia to nie utrata danych.
    omitted: z
      .object({
        notInDocument: z.number().int().min(0),
        notMoney: z.number().int().min(0),
        incomplete: z.number().int().min(0),
        duplicates: z.number().int().min(0),
      })
      .optional(),
  }),
  findings: z.array(FindingSchema),
});

// ── Żądania i odpowiedzi API (rozmowa przeglądarki z backendem) ───────────────

export const OcrRequestSchema = z.object({
  pages: z
    .array(z.object({ page: pageNumber, image: z.string().min(100).max(4_000_000) }))
    .min(1)
    .max(OCR_REQUEST_MAX_PAGES),
});

/** Rodzaje bloków strony we wspólnym formacie aplikacji, niezależnym od dostawcy OCR. */
export const BLOCK_TYPES = [
  'title',
  'text',
  'list',
  'table',
  'caption',
  'header',
  'footer',
  'footnote',
  'image',
  'other',
] as const;

/**
 * Jeden blok strony rozpoznany przez OCR, we wspólnym formacie:
 *  - type: rodzaj bloku z listy powyżej,
 *  - box: prostokąt [x1, y1, x2, y2] w skali 0–1000 od lewego górnego rogu strony,
 *  - text: czysty tekst; wiersze tabeli w osobnych liniach, komórki rozdzielone znakiem "|".
 * Każdy adapter OCR tłumaczy odpowiedź swojego dostawcy na ten format.
 */
export const OcrBlockSchema = z.object({
  type: z.enum(BLOCK_TYPES),
  box: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  text: z.string(),
});

/**
 * Jak skończyło się rozpoznawanie obrazu jednej strony:
 *  - read: usługa odczytała treść,
 *  - empty: usługa poprawnie odpowiedziała, że na obrazie nic nie widzi,
 *  - incomplete: odpowiedź usługi została ucięta,
 *  - failed: usługa zgłosiła błąd albo nie oddała tej strony.
 */
export const OCR_STATUSES = ['read', 'empty', 'incomplete', 'failed'] as const;

export const OcrResponseSchema = z.object({
  pages: z.array(
    z.object({
      page: pageNumber,
      // Starsza wersja serwera przysyła tylko "ok"; nowsza także dokładny "status".
      ok: z.boolean(),
      status: z.enum(OCR_STATUSES).optional(),
      blocks: z.array(OcrBlockSchema),
    }),
  ),
  // Pomiar żądania na serwerze (kolejka, paczka, odczyty pojedyncze), bez treści.
  // Starszy serwer tego nie przysyła.
  timing: z
    .object({
      queueMs: z.number().min(0),
      packMs: z.number().min(0),
      singleMs: z.number().min(0),
      retried: z.number().int().min(0),
    })
    .optional(),
});

export const AnalyzeRequestSchema = z.object({
  pages: z
    .array(z.object({ page: pageNumber, text: z.string(), source: PageSourceSchema }))
    .min(1)
    .max(MAX_PAGES),
});

export const AnalyzeResponseSchema = z.object({
  model: z.string(),
  chunks: z.number().int().min(1),
  result: ModelResponseSchema,
  // Czas każdego pytania do modelu (rodzaj i milisekundy). Starszy serwer tego nie przysyła.
  questions: z.array(z.object({ question: z.string(), ms: z.number().min(0) })).optional(),
});

export const ApiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    retryAfterSec: z.number().optional(),
  }),
});

// ── Typy TypeScript wyliczone ze schematów ────────────────────────────────────

export type ModelResponse = z.infer<typeof ModelResponseSchema>;
export type Description = z.infer<typeof DescriptionSchema>;
export type Numbers = z.infer<typeof NumbersSchema>;
/** Wynik jednego fragmentu długiego dokumentu: jego opis i jego liczby. */
export type ChunkResponse = z.infer<typeof ChunkDescriptionSchema> &
  Numbers &
  Pick<ModelResponse, 'discrepancies' | 'relations' | 'deadlines' | 'consistency'>;
export type Overview = z.infer<typeof OverviewSchema>;
export type Analysis = z.infer<typeof AnalysisSchema>;
export type Finding = z.infer<typeof FindingSchema>;
export type Discrepancy = Analysis['discrepancies'][number];
/** Rozbieżność w postaci podanej przez model, przed sprawdzeniem cytatów. */
export type ReportedDiscrepancy = z.infer<typeof discrepancy>;
/** Powiązanie w postaci podanej przez model, przed sprawdzeniem cytatów. */
export type ReportedRelation = z.infer<typeof relation>;
export type Relation = Analysis['relations'][number];
export type Deadline = z.infer<typeof DeadlineSchema>;
export type PageSource = z.infer<typeof PageSourceSchema>;
export type PageCheck = z.infer<typeof PageCheckSchema>;
export type PageText = z.infer<typeof AnalyzeRequestSchema>['pages'][number];
export type OcrBlock = z.infer<typeof OcrBlockSchema>;
export type OcrStatus = (typeof OCR_STATUSES)[number];
export type OcrResponse = z.infer<typeof OcrResponseSchema>;
export type OcrPageResult = OcrResponse['pages'][number];
