import { beforeEach, describe, expect, it } from 'vitest';
import { config } from './config';
import { checkOcrPages, checkRateLimit, resetRateLimits } from './rateLimit';

describe('checkRateLimit', () => {
  beforeEach(() => resetRateLimits());

  it('przepuszcza żądania do limitu na minutę, potem podaje czas oczekiwania', () => {
    const now = 1_000_000;
    for (let i = 0; i < config.perMinute; i++) {
      expect(checkRateLimit('1.2.3.4', '/analyze', now)).toBeNull();
    }
    const wait = checkRateLimit('1.2.3.4', '/analyze', now + 10_000);
    expect(wait).toBe(50);
  });

  it('po upływie minuty licznik się zeruje', () => {
    const now = 1_000_000;
    for (let i = 0; i <= config.perMinute; i++) checkRateLimit('1.2.3.4', '/analyze', now);
    expect(checkRateLimit('1.2.3.4', '/analyze', now + 61_000)).toBeNull();
  });

  it('liczy osobno każdy adres IP i każdą ścieżkę', () => {
    const now = 1_000_000;
    for (let i = 0; i <= config.perMinute; i++) checkRateLimit('1.2.3.4', '/analyze', now);
    expect(checkRateLimit('5.6.7.8', '/analyze', now)).toBeNull();
    expect(checkRateLimit('1.2.3.4', '/ocr', now)).toBeNull();
  });

  it('odczyt obrazu ma własny, wyższy limit żądań na minutę (dokument idzie w paczkach)', () => {
    const now = 1_000_000;
    for (let i = 0; i < config.ocrRequestsPerMinute; i++) {
      expect(checkRateLimit('1.2.3.4', '/ocr', now)).toBeNull();
    }
    expect(checkRateLimit('1.2.3.4', '/ocr', now)).toBe(60);
  });
});

describe('checkOcrPages: dobowy budżet stron wysłanych do OCR', () => {
  beforeEach(() => resetRateLimits());

  it('liczy strony, a nie żądania, osobno dla każdego adresu', () => {
    const now = 1_000_000;
    expect(checkOcrPages('1.2.3.4', config.ocrPagesPerDay - 10, now)).toBeNull();
    expect(checkOcrPages('1.2.3.4', 10, now)).toBeNull();
    // Budżet wyczerpany co do strony: kolejna paczka już nie przejdzie.
    expect(checkOcrPages('1.2.3.4', 1, now)).toBe(24 * 60 * 60);
    expect(checkOcrPages('5.6.7.8', 15, now)).toBeNull();
  });

  it('paczka, która przekroczyłaby budżet, nie jest doliczana', () => {
    const now = 1_000_000;
    checkOcrPages('1.2.3.4', config.ocrPagesPerDay - 5, now);
    expect(checkOcrPages('1.2.3.4', 15, now)).not.toBeNull();
    expect(checkOcrPages('1.2.3.4', 5, now)).toBeNull();
  });

  it('pilnuje też łącznego budżetu wszystkich adresów', () => {
    const now = 1_000_000;
    const full = Math.floor(config.ocrPagesGlobalPerDay / config.ocrPagesPerDay);
    for (let i = 0; i < full; i++) {
      expect(checkOcrPages(`10.0.0.${i}`, config.ocrPagesPerDay, now)).toBeNull();
    }
    const rest = config.ocrPagesGlobalPerDay - full * config.ocrPagesPerDay;
    expect(checkOcrPages('10.9.9.9', rest + 1, now)).not.toBeNull();
  });

  it('budżet odnawia się po dobie', () => {
    const now = 1_000_000;
    checkOcrPages('1.2.3.4', config.ocrPagesPerDay, now);
    expect(checkOcrPages('1.2.3.4', 15, now + 24 * 60 * 60 * 1000 + 1)).toBeNull();
  });
});
