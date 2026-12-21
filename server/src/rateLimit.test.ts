import { beforeEach, describe, expect, it } from 'vitest';
import { config } from './config';
import { checkRateLimit, resetRateLimits } from './rateLimit';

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
});
