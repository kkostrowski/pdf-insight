import type { OcrBlock } from '../../../shared/schema';

// Umowa między aplikacją a dostawcami AI.
// Reszta serwera zna tylko te dwa interfejsy. Żeby podłączyć innego dostawcę (np. Gemini),
// wystarczy napisać jeden plik spełniający interfejs i dopisać go do listy w providers/index.ts.
// Kolejka, ponowienia, prompt, walidacja i scalanie wyników nie zmieniają się.

/** Jedna wiadomość w rozmowie z modelem językowym. */
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/**
 * Błąd usługi dostawcy. "permanent" = ponowienie nic nie da (np. zły klucz, odrzucony plik),
 * więc kolejka nie marnuje na nie czasu.
 */
export class ProviderError extends Error {
  constructor(
    message: string,
    readonly permanent: boolean,
  ) {
    super(message);
  }
}

/**
 * Wynik rozpoznania jednej strony. Cztery różne sytuacje, których nie wolno mylić:
 *  - read: usługa odczytała treść (bloki w kolejności czytania),
 *  - empty: usługa skończyła poprawnie i nie podała żadnej treści,
 *  - incomplete: odpowiedź została ucięta, więc nie wolno jej ufać,
 *  - failed: usługa zgłosiła błąd w treści odpowiedzi albo nie oddała tej strony.
 */
export type OcrPageOutcome =
  { status: 'read'; blocks: OcrBlock[] } | { status: 'empty' | 'incomplete' | 'failed' };

/** Dostawca OCR: z obrazów stron robi listy bloków we wspólnym formacie aplikacji. */
export interface OcrProvider {
  /** Nazwa do dziennika i komunikatów. */
  readonly name: string;
  /** Czy dostawca ma komplet ustawień (klucz API). */
  readonly ready: boolean;
  /**
   * Rozpoznaje strony podane jako obrazy JPEG w jednym wywołaniu usługi i dla każdej mówi
   * wprost, jak to się skończyło. Wyniki są w kolejności podanych obrazów i jest ich tyle samo.
   * Jak wysłać kilka stron naraz, decyduje adapter (np. pakuje je do jednego pliku).
   * Błąd połączenia albo kod błędu HTTP zgłasza wyjątkiem. "signal" przerywa wywołanie
   * po upływie czasu albo gdy klient zrezygnował.
   */
  recognize(jpegs: Array<Uint8Array<ArrayBuffer>>, signal: AbortSignal): Promise<OcrPageOutcome[]>;
}

/** Dostawca modelu językowego: dostaje rozmowę, zwraca odpowiedź w postaci tekstu JSON. */
export interface LlmProvider {
  readonly name: string;
  /** Nazwa modelu, zapisywana w wyniku analizy. */
  readonly model: string;
  readonly ready: boolean;
  /**
   * Wysyła rozmowę i zwraca surowy tekst odpowiedzi (oczekiwany JSON).
   * "reasoning" mówi, czy model ma się przed odpowiedzią namyślać (wolniej, staranniej).
   * Kształt danych sprawdza wspólny kod (Zod), nie dostawca.
   * Problemy zgłasza przez HttpError z kodem TIMEOUT albo AI_UNAVAILABLE.
   * "signal" (opcjonalny) przerywa wywołanie, gdy klient zrezygnował z analizy.
   */
  completeJson(messages: ChatMessage[], reasoning: boolean, signal?: AbortSignal): Promise<string>;
}
