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

  /** Limity analiz (/analyze) na jeden adres IP i łączny limit dobowy (ochrona portfela). */
  perMinute: 10,
  perDay: 80,
  globalPerDay: 600,
  /**
   * Limity odczytu obrazu (/ocr). Dokument idzie w paczkach, więc jedna analiza to kilka
   * żądań: na minutę liczymy żądania, a na dobę strony, bo to za stronę płaci się dostawcy.
   * 60 żądań to np. trzy dokumenty po 300 stron. Dobowy limit stron z jednego adresu
   * i łączny dla wszystkich ogranicza koszt niezależnie od tego, co deklaruje przeglądarka.
   */
  ocrRequestsPerMinute: 60,
  ocrPagesPerDay: 3000,
  ocrPagesGlobalPerDay: 20_000,

  /** Największy rozmiar żądania w bajtach: osobno dla obrazów stron i dla tekstu. */
  maxOcrBodyBytes: 16 * 1024 * 1024,
  maxAnalyzeBodyBytes: 3 * 1024 * 1024,

  /**
   * Ile wywołań usługi OCR prowadzimy naraz (DeepSeek pozwala na 15 równoległych).
   * Wywołaniem jest paczka stron albo pojedyncza strona czytana ponownie.
   */
  ocrConcurrency: 12,
  /**
   * Limity czasu w milisekundach. Typowo paczka 15 stron wraca po 5–7 s, pojedyncza strona
   * po 2–4 s, a odpowiedź modelu po 6–17 s.
   *  - ocrPackTimeoutMs: najdłuższe czekanie na odpowiedź o całej paczce,
   *  - ocrTimeoutMs i ocrBudgetMs: jedna próba pojedynczej strony i wszystkie jej próby razem,
   *  - ocrRequestBudgetMs: całe żądanie /ocr (paczka i ponowienia braków),
   *  - llmTimeoutMs: jedna próba modelu; dwie mieszczą się w 90 s, po których przeglądarka
   *    przestaje czekać.
   */
  ocrPackTimeoutMs: 20_000,
  ocrTimeoutMs: 10_000,
  ocrBudgetMs: 15_000,
  ocrRequestBudgetMs: 30_000,
  llmTimeoutMs: 40_000,
};
