import { describe, expect, it } from 'vitest';
import {
  currenciesIn,
  currencyAgrees,
  dateCandidates,
  findQuote,
  hasNumber,
  numberCandidates,
  usesMonthFirstDates,
} from './verify';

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

  it('nie znajduje liczby w środku ciągu cyfr innej liczby', () => {
    // 6320 to cyfry ze środka zapisu "163 200": dawniej szukanie po sklejonych cyfrach je znajdowało.
    expect(hasNumber('wynagrodzenie 163 200 zł', 6320)).toBe(false);
    expect(hasNumber('wynagrodzenie 163 200 zł', 163200)).toBe(true);
  });

  it('czyta małą stawkę i wartość z mnożnikiem', () => {
    expect(hasNumber('cena promocyjna 1 PLN netto', 1)).toBe(true);
    expect(hasNumber('budżet projektu to 4,2 mln zł', 4200000)).toBe(true);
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

  it('zapis z kropkami daje jedną datę: dzień.miesiąc.rok', () => {
    expect([...dateCandidates('termin: 04.07.2025')]).toEqual(['2025-07-04']);
  });

  it('zapis z ukośnikami czyta po amerykańsku tylko wtedy, gdy dokument tak pisze daty', () => {
    expect([...dateCandidates('due 04/07/2025')]).toEqual(['2025-07-04']);
    expect([...dateCandidates('due 04/07/2025', true)]).toEqual(['2025-04-07']);
    // Dzień.miesiąc dałby 25. miesiąc, więc to musi być zapis amerykański.
    expect([...dateCandidates('due 3/25/2026')]).toEqual(['2026-03-25']);
    expect(usesMonthFirstDates('Invoice date 3/25/2026, due 04/07/2026')).toBe(true);
    expect(usesMonthFirstDates('Termin 25/03/2026 oraz 04/07/2026')).toBe(false);
  });
});

describe('findQuote', () => {
  const page = 'Pakiet kosztuje\n1 PLN netto1. Potem 349,00 PLN\nmiesięcznie. Wartość 163 200 zł.';

  it('odnajduje cytat mimo innego łamania wierszy, interpunkcji i odnośnika przypisu', () => {
    expect(findQuote(page, 'Pakiet kosztuje 1 PLN netto')).not.toBeNull();
    expect(findQuote(page, 'potem 349,00 PLN miesięcznie')).not.toBeNull();
  });

  it('nie odnajduje parafrazy ani pustego cytatu', () => {
    expect(findQuote(page, 'Pakiet jest wyceniony na 1 PLN')).toBeNull();
    expect(findQuote(page, '  ')).toBeNull();
  });

  it('nie dopasowuje cytatu, który przecinałby liczbę', () => {
    expect(findQuote('rabat 21 PLN', '1 PLN')).toBeNull();
    expect(findQuote(page, '200 zł')).toBeNull();
    expect(findQuote(page, 'Wartość 163')).toBeNull();
  });

  it('przyjmuje cytat skrócony wielokropkiem, gdy części stoją po kolei i blisko siebie', () => {
    const table =
      'Etap Zakres Kwota\nA1 Analiza i warsztaty 15% 3 400,00 zł\nA2 Wdrożenie 85% 9 100,00 zł';
    expect(findQuote(table, 'A2 ... 9 100,00 zł')).not.toBeNull();
    expect(findQuote(table, 'A2 ... 3 400,00 zł')).toBeNull(); // zła kolejność
    expect(findQuote(`A1 start ${'x '.repeat(300)} 3 400,00 zł`, 'A1 … 3 400,00 zł')).toBeNull(); // za daleko
  });

  it('zwraca cytat z najbliższym otoczeniem', () => {
    expect(findQuote('Hosting: 730 USD rocznie', 'Hosting: 730')).toContain('USD');
  });
});

describe('currenciesIn / currencyAgrees', () => {
  it('rozpoznaje kody i zapisy potoczne, a nie zwykłe słowa', () => {
    expect([...currenciesIn('5 zł, 10 złotych, 3 EUR, 7 euro, €9, $4')].sort()).toEqual([
      '$',
      'EUR',
      'PLN',
    ]);
    expect(currenciesIn('Złożono wniosek nad ranem. VAT 23%.').size).toBe(0);
  });

  it('nie potwierdza waluty innej niż ta przy liczbie', () => {
    expect(currencyAgrees('EUR', ['Hosting 730 USD'])).toBe(false);
    expect(currencyAgrees('USD', ['Hosting 730 USD'])).toBe(true);
    expect(currencyAgrees('USD', ['Total $1,200.00'])).toBe(true);
  });

  it('gdy cytat nie nazywa waluty, bierze ją z otoczenia', () => {
    expect(currencyAgrees('USD', ['Hosting 730', ' Hosting 730 USD rocznie '])).toBe(true);
    expect(currencyAgrees('EUR', ['Hosting 730', ' Hosting 730 USD rocznie '])).toBe(false);
  });

  it('z nagłówka strony przejmuje walutę tylko wtedy, gdy jest jedyna', () => {
    const row = '55,00 23% 12,65';
    expect(currencyAgrees('PLN', [row, row, 'Faktura. Kwoty w PLN.\n55,00 23% 12,65'])).toBe(true);
    expect(currencyAgrees('PLN', [row, row, 'Kwoty w PLN lub EUR.\n55,00 23% 12,65'])).toBe(false);
    expect(currencyAgrees('PLN', [row, row, row, row])).toBe(false);
  });
});
