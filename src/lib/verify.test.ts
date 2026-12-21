import { describe, expect, it } from 'vitest';
import { dateCandidates, hasNumber, numberCandidates } from './verify';

describe('numberCandidates / hasNumber', () => {
  it('czyta polski zapis ze spacjami i przecinkiem', () => {
    expect(hasNumber('wynagrodzenie 148 200,00 zł netto', 148200)).toBe(true);
    expect(hasNumber('do zapłaty: 31 470,50 zł', 31470.5)).toBe(true);
  });

  it('czyta liczbę rozbitą między wiersze i twarde spacje', () => {
    expect(hasNumber('abonament (317\n400,00 zł za 24 miesiące)', 317400)).toBe(true);
    expect(hasNumber('kapitał 3\u00a0750\u00a0000,00 zł', 3750000)).toBe(true);
  });

  it('czyta zapis angielski i liczby dwuznaczne', () => {
    expect(hasNumber('total 1,250.00 USD', 1250)).toBe(true);
    expect(hasNumber('conversion 7.3%', 7.3)).toBe(true);
    expect([...numberCandidates('12,500')].sort((a, b) => a - b)).toEqual([12.5, 12500]);
  });

  it('rozumie mnożniki', () => {
    expect(hasNumber('wzrost przychodów o 3,6\nmln zł rocznie', 3600000)).toBe(true);
    expect(hasNumber('około 15 tys. zł', 15000)).toBe(true);
  });

  it('radzi sobie z liczbami sklejonymi w tabeli', () => {
    expect(hasNumber('Razem 5 600 100%', 5600)).toBe(true);
    expect(hasNumber('41 250,00 96 250,00', 96250)).toBe(true);
  });

  it('nie potwierdza liczby, której w tekście nie ma', () => {
    expect(hasNumber('wynagrodzenie 148 200,00 zł', 148300)).toBe(false);
    expect(hasNumber('stawka 180 zł za godzinę', 80)).toBe(false);
    expect(hasNumber('umowa nr 7/2025', 1)).toBe(false);
  });
});

describe('dateCandidates', () => {
  it('czyta daty w zapisie z kropkami jako dzień.miesiąc.rok', () => {
    const dates = dateCandidates('zawarta w dniu 15.05.2025 r., termin 30.05.2025');
    expect(dates.has('2025-05-15')).toBe(true);
    expect(dates.has('2025-05-30')).toBe(true);
  });

  it('czyta daty słowne po polsku, także przez koniec wiersza', () => {
    const dates = dateCandidates(
      'od 1 lipca 2025 r. do 30\nczerwca 2027 r., spotkanie: wtorek, 18 lutego 2025 r.',
    );
    expect([...dates].sort()).toEqual(['2025-02-18', '2025-07-01', '2027-06-30']);
  });

  it('czyta daty ISO i angielskie', () => {
    const dates = dateCandidates('Issued 2025-09-01. Due May 9, 2025 or 5 June 2025.');
    expect([...dates].sort()).toEqual(['2025-05-09', '2025-06-05', '2025-09-01']);
  });

  it('nie wymyśla dat z nieprecyzyjnych określeń', () => {
    const dates = dateCandidates(
      'planowany start: I kwartał 2027 r.; raport do 5. dnia każdego miesiąca',
    );
    expect(dates.size).toBe(0);
  });

  it('pomija nieistniejące dni', () => {
    expect(dateCandidates('31.02.2026').size).toBe(0);
  });
});
