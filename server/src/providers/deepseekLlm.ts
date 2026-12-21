import { config } from '../config';
import { HttpError } from '../http';
import type { LlmProvider } from './types';

// Adapter modelu językowego dla DeepSeek.
// To jedyny plik, który zna adres i parametry tej usługi.

const CHAT_URL = 'https://api.deepseek.com/chat/completions';

export const deepseekLlm: LlmProvider = {
  name: 'deepseek',
  model: config.model,
  ready: Boolean(config.deepseekApiKey),

  /**
   * Wysyła rozmowę do modelu i zwraca jego odpowiedź jako tekst.
   * Prosimy o "tryb JSON", ale to tylko obietnica poprawnej składni: kształt danych
   * i tak sprawdza wspólny kod (Zod) po odebraniu odpowiedzi.
   */
  async completeJson(messages, reasoning, signal) {
    // Namysł włączamy tylko tam, gdzie wywołujący o to prosi; jego siłę ustawia LLM_EFFORT
    // ("none" wyłącza go całkowicie).
    const thinking =
      reasoning && config.effort !== 'none'
        ? { thinking: { type: 'enabled' }, reasoning_effort: config.effort }
        : { thinking: { type: 'disabled' } };

    let response: Response;
    try {
      response = await fetch(CHAT_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.deepseekApiKey}`,
        },
        body: JSON.stringify({
          model: config.model,
          messages,
          response_format: { type: 'json_object' },
          max_tokens: 16_000,
          ...thinking,
        }),
        // Przerywamy po limicie czasu albo gdy klient zrezygnował (nie płacimy za zbędną odpowiedź).
        signal: AbortSignal.any([
          AbortSignal.timeout(config.llmTimeoutMs),
          ...(signal ? [signal] : []),
        ]),
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') {
        throw new HttpError(504, 'TIMEOUT', 'Model AI nie odpowiedział na czas. Spróbuj ponownie.');
      }
      throw new HttpError(503, 'AI_UNAVAILABLE', 'Nie udało się połączyć z usługą AI.');
    }

    if (!response.ok) {
      // Nie przekazujemy dalej treści błędu dostawcy: mogłaby zdradzić szczegóły konta.
      throw new HttpError(
        503,
        'AI_UNAVAILABLE',
        `Usługa AI jest chwilowo niedostępna (kod ${response.status}). Spróbuj ponownie później.`,
      );
    }

    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return data.choices?.[0]?.message?.content ?? '';
  },
};
