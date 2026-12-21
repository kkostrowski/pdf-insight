// Ustawienia backendu. Wartości wrażliwe (klucz API) przychodzą ze zmiennych środowiskowych,
// czyli z pliku na serwerze, którego nie ma w repozytorium.

/** Zamienia tekst "a, b ,c" na listę ["a", "b", "c"]. */
function parseList(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

export const config = {
  /** Port, na którym słucha serwer (tylko adres lokalny; do internetu wystawia go Nginx). */
  port: Number(process.env.PORT ?? 3010),
  /** Którego dostawcy używamy do OCR, a którego do analizy (adaptery w folderze providers). */
  ocrProvider: process.env.OCR_PROVIDER ?? 'deepseek',
  llmProvider: process.env.LLM_PROVIDER ?? 'deepseek',
  /** Klucz API DeepSeek. Każdy dostawca ma własną zmienną z kluczem. */
  deepseekApiKey: process.env.DEEPSEEK_API_KEY ?? '',
  /** Strony, które mogą wywoływać to API (CORS). */
  allowedOrigins: parseList(process.env.ALLOWED_ORIGINS),
  /** Nazwa modelu językowego. */
  model: process.env.LLM_MODEL ?? 'deepseek-flash',
  /** Siła "namysłu" modelu przy opisie dokumentu: none | low | high | max. Niższa = szybciej. */
  effort: process.env.LLM_EFFORT ?? 'low',

  /** Limity żądań na jeden adres IP i łączny limit dobowy (ochrona portfela). */
  perMinute: 10,
  perDay: 80,
  globalPerDay: 600,

  /** Największy rozmiar żądania w bajtach: osobno dla obrazów stron i dla tekstu. */
  maxOcrBodyBytes: 16 * 1024 * 1024,
  maxAnalyzeBodyBytes: 3 * 1024 * 1024,

  /** Ile stron naraz wysyłamy do OCR (DeepSeek pozwala na 15 równoległych). */
  ocrConcurrency: 12,
  /**
   * Limity czasu w milisekundach. Typowo OCR strony trwa 2–4 s, a odpowiedź modelu 6–17 s.
   * Jedna strona ma na OCR łącznie ocrBudgetMs (ze wszystkimi ponowieniami), a jedna próba
   * modelu llmTimeoutMs: dwie próby mieszczą się w 90 s, po których przeglądarka przestaje czekać.
   */
  ocrTimeoutMs: 10_000,
  ocrBudgetMs: 15_000,
  llmTimeoutMs: 40_000,
};
