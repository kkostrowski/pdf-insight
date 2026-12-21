import { z } from 'zod';
import { MAX_OCR_PAGES, MAX_PAGES } from './limits';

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

/** Jedna rozbieżność: rodzaj, opis i miejsca w dokumencie (strona + dosłowny cytat). */
const discrepancy = z.object({
  kind: z.enum(DISCREPANCY_KINDS),
  description: text,
  sources: z.array(z.object({ page: pageNumber, quote: z.string() })),
});

/** Skąd pochodzi treść strony: z tekstu PDF, z obrazu (OCR) albo z obu. */
export const PageSourceSchema = z.enum(['text', 'image', 'mixed']);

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
    (list) =>
      Array.isArray(list)
        ? list.filter(
            (entry: unknown) =>
              typeof entry !== 'object' || entry === null || !Object.values(entry).includes(null),
          )
        : list,
    z.array(item),
  );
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
});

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
 * Schemat z briefu. Wszystkie wymagane pola mają nazwy i typy z briefu.
 * Dodane pola (brief na to pozwala): quote, sourcePage, sourceType i verified przy kwotach
 * i datach oraz obiekty meta i findings.
 */
export const AnalysisSchema = z.object({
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
  amounts: z.array(
    z.object({
      value: z.number(),
      currency,
      context: text,
      // Dosłowny fragment dokumentu, z którego pochodzi wartość. Pusty, gdy cytatu
      // podanego przez model nie udało się odnaleźć w dokumencie.
      quote: z.string(),
      sourcePage: pageNumber,
      sourceType: PageSourceSchema,
      verified: z.boolean(),
    }),
  ),
  dates: z.array(
    z.object({
      date: isoDate,
      context: text,
      quote: z.string(),
      sourcePage: pageNumber,
      sourceType: PageSourceSchema,
      verified: z.boolean(),
    }),
  ),
  keywords: z.array(text),
  // Rozbieżności w treści dokumentu. Każda ma co najmniej dwa miejsca odnalezione na stronach.
  // "default" pozwala otworzyć z historii wyniki zapisane przed dodaniem tego pola.
  discrepancies: z
    .array(discrepancy.extend({ sources: discrepancy.shape.sources.min(2) }))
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
  }),
  findings: z.array(FindingSchema),
});

// ── Żądania i odpowiedzi API (rozmowa przeglądarki z backendem) ───────────────

export const OcrRequestSchema = z.object({
  pages: z
    .array(z.object({ page: pageNumber, image: z.string().min(100).max(4_000_000) }))
    .min(1)
    .max(MAX_OCR_PAGES),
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

export const OcrResponseSchema = z.object({
  pages: z.array(z.object({ page: pageNumber, ok: z.boolean(), blocks: z.array(OcrBlockSchema) })),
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
  Pick<ModelResponse, 'discrepancies'>;
export type Overview = z.infer<typeof OverviewSchema>;
export type Analysis = z.infer<typeof AnalysisSchema>;
export type Finding = z.infer<typeof FindingSchema>;
export type Discrepancy = Analysis['discrepancies'][number];
/** Rozbieżność w postaci podanej przez model, przed sprawdzeniem cytatów. */
export type ReportedDiscrepancy = z.infer<typeof discrepancy>;
export type PageSource = z.infer<typeof PageSourceSchema>;
export type PageText = z.infer<typeof AnalyzeRequestSchema>['pages'][number];
export type OcrBlock = z.infer<typeof OcrBlockSchema>;
export type OcrPageResult = z.infer<typeof OcrResponseSchema>['pages'][number];
