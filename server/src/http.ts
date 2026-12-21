import type { IncomingMessage, ServerResponse } from 'node:http';

/** Kody błędów zwracane przeglądarce. Dzięki nim frontend wie, co poszło nie tak. */
export type ErrorCode =
  | 'INVALID_REQUEST'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'TOO_LARGE'
  | 'TOO_SHORT'
  | 'RATE_LIMITED'
  | 'AI_INVALID'
  | 'AI_UNAVAILABLE'
  | 'TIMEOUT'
  | 'INTERNAL';

/**
 * Błąd, który wiemy jak pokazać użytkownikowi: ma kod HTTP, kod własny i komunikat po polsku.
 * Każdy inny (nieprzewidziany) błąd kończy się ogólnym komunikatem "INTERNAL".
 */
export class HttpError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly retryAfterSec?: number;

  constructor(status: number, code: ErrorCode, message: string, retryAfterSec?: number) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfterSec = retryAfterSec;
  }
}

/**
 * Czyta treść żądania kawałek po kawałku i zamienia ją na obiekt (JSON).
 * Liczy bajty w trakcie: gdy przekroczą limit, przestaje je zapisywać i zwraca błąd 413.
 * Dzięki temu nikt nie zapcha pamięci serwera ogromnym żądaniem.
 */
export function readJsonBody(req: IncomingMessage, maxBytes: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;

    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (tooLarge) return;
      if (size > maxBytes) {
        tooLarge = true;
        chunks.length = 0;
        reject(new HttpError(413, 'TOO_LARGE', 'Żądanie jest za duże.'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) return;
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpError(400, 'INVALID_REQUEST', 'Nieprawidłowy format żądania.'));
      }
    });
    req.on('error', () => {
      reject(new HttpError(400, 'INVALID_REQUEST', 'Nie udało się odczytać żądania.'));
    });
  });
}

/** Wysyła odpowiedź w formacie JSON z podanym kodem HTTP i nagłówkami. */
export function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(JSON.stringify(body));
}
