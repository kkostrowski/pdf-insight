import { config } from '../config';
import { deepseekLlm } from './deepseekLlm';
import { deepseekOcr } from './deepseekOcr';
import type { LlmProvider, OcrProvider } from './types';

// Wybór dostawców. Lista dostępnych adapterów jest tutaj i tylko tutaj.
// Nowy dostawca = nowy plik w tym folderze + jeden wpis poniżej + zmienna środowiskowa
// OCR_PROVIDER albo LLM_PROVIDER na serwerze. Reszta kodu pozostaje bez zmian.

const OCR_PROVIDERS: Record<string, OcrProvider> = { deepseek: deepseekOcr };
const LLM_PROVIDERS: Record<string, LlmProvider> = { deepseek: deepseekLlm };

/** Zwraca dostawcę o podanej nazwie albo przerywa start serwera czytelnym błędem. */
function pick<T>(available: Record<string, T>, name: string, setting: string): T {
  const provider = available[name];
  if (!provider) {
    throw new Error(
      `Nieznany dostawca "${name}" w ustawieniu ${setting}. Dostępni: ${Object.keys(available).join(', ')}.`,
    );
  }
  return provider;
}

export const ocrProvider = pick(OCR_PROVIDERS, config.ocrProvider, 'OCR_PROVIDER');
export const llmProvider = pick(LLM_PROVIDERS, config.llmProvider, 'LLM_PROVIDER');
