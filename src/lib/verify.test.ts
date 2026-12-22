import { describe, expect, it } from 'vitest';
import {
  currenciesIn,
  currencyAgrees,
  dateCandidates,
  basisClash,
  clausesAt,
  currenciesBeside,
  findQuote,
  findQuotes,
  sameWording,
  textAround,
  wordsBeside,
  hasNumber,
  numberCandidates,
  numberStyle,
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

  it('zapis z kilkoma znakami ma jedno odczytanie, a błędne grupy nie są liczbą', () => {
    expect([...numberCandidates('1,350,000')]).toEqual([1350000]);
    expect([...numberCandidates('1.350.000')]).toEqual([1350000]);
    expect([...numberCandidates('1.350.000,75')]).toEqual([1350000.75]);
    expect(hasNumber('1,350,000 USD', 1350)).toBe(false);
    expect([...numberCandidates('1,350,00')]).toEqual([]);
  });

  it('ustala rolę przecinka i kropki tylko z zapisów jednoznacznych', () => {
    const roles = (text: string) => {
      const style = numberStyle(text);
      return { thousands: [...style.thousands].join(''), decimal: [...style.decimal].join('') };
    };
    expect(roles('Budget 3,600,000 USD')).toEqual({ thousands: ',', decimal: '' });
    expect(roles('Total 1,350.00 USD')).toEqual({ thousands: ',', decimal: '.' });
    expect(roles('Razem 1.350,00 zł')).toEqual({ thousands: '.', decimal: ',' });
    expect(roles('Stawka 148 200,50 zł i 3,5%')).toEqual({ thousands: '', decimal: ',' });
    expect(roles('Fee $12.50')).toEqual({ thousands: '', decimal: '.' });
    // Data, godzina, numer punktu, wyliczenie i sam zapis dwuznaczny niczego nie dowodzą.
    expect(roles('Dnia 12.03.2026 o godz. 15.00, pkt 2.1 oraz 3,4. Kwota 2,400 USD')).toEqual({
      thousands: '',
      decimal: '',
    });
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

  it('liczba po znaku procentu to osobna liczba, a nie środek większej', () => {
    // "100% 271 300" to dwie liczby; "100 271 300" i "1.271.300" to jedna, której nie wolno ciąć.
    expect(findQuote('Razem 100% 271 300,00 zł', 'Razem ... 271 300,00 zł')).not.toBeNull();
    expect(findQuote('Razem 100 271 300,00 zł', '271 300,00 zł')).toBeNull();
    expect(findQuote('kwota 1.271.300 zł', '271.300 zł')).toBeNull();
  });

  it('przyjmuje cytat skrócony wielokropkiem, gdy części stoją po kolei i blisko siebie', () => {
    const table =
      'Etap Zakres Kwota\nA1 Analiza i warsztaty 15% 3 400,00 zł\nA2 Wdrożenie 85% 9 100,00 zł';
    expect(findQuote(table, 'A2 ... 9 100,00 zł')).not.toBeNull();
    expect(findQuote(table, 'A2 ... 3 400,00 zł')).toBeNull(); // zła kolejność
    expect(findQuote(`A1 start ${'x '.repeat(300)} 3 400,00 zł`, 'A1 … 3 400,00 zł')).toBeNull(); // za daleko
  });

  it('podaje położenie cytatu na stronie i jego najbliższe otoczenie', () => {
    const page = 'Hosting: 730 USD rocznie';
    const match = findQuote(page, 'Hosting: 730');
    expect(match).toMatchObject({ start: 0, end: 12 });
    expect(textAround(page, match!)).toContain('USD');
  });

  it('znajduje każde wystąpienie cytatu osobno', () => {
    const page = 'Opłata 90,00 zł netto za sztukę.\nRazem: opłata 90,00 zł netto.';
    const matches = findQuotes(page, '90,00 zł netto');
    expect(matches).toHaveLength(2);
    expect(matches[0].end).toBeLessThanOrEqual(matches[1].start);
    expect(page.slice(matches[1].start, matches[1].end)).toBe('90,00 zł netto');
  });

  it('znajduje cytat mimo znaku przypisu doklejonego do ostatniego słowa', () => {
    expect(
      findQuote('Pakiet kosztuje 5 PLN netto¹. Od drugiego miesiąca', '5 PLN netto'),
    ).not.toBeNull();
  });

  it('podaje słowa stojące tuż obok cytatu', () => {
    const page = 'Zamawiający zapłaci zaliczkę w terminie 10 dni.';
    expect(wordsBeside(page, findQuote(page, 'zapłaci zaliczkę w terminie')!)).toEqual({
      before: 'zamawiający',
      after: '10',
    });
  });
});

describe('clausesAt', () => {
  const page =
    'Opłata wynosi 400,00 zł netto do dnia 30 czerwca 2025 r., a od dnia 1 lipca 2025 r.\n' +
    'w wysokości 450,00 zł netto (553,50 zł brutto). Strony ustalają termin.\n' +
    'Tabela\nA1 Analiza 10.01.2025 1 000,00 zł\nA2 Wdrożenie 20.02.2025 2 000,00 zł';

  it('dzieli zdanie na części: data należy do kwoty z tej samej części', () => {
    const clauses = clausesAt(
      page,
      findQuote(page, 'do dnia 30 czerwca 2025 r., a od dnia 1 lipca 2025 r.')!,
    );
    expect(clauses).toHaveLength(2);
    expect(clauses[0]).toContain('400,00');
    expect(clauses[0]).not.toContain('450,00');
    expect(clauses[1]).toContain('450,00');
    expect(clauses[1]).not.toContain('553,50'); // nawias to osobna część
  });

  it('nie dzieli zdania na końcu wiersza, a wiersz tabeli traktuje osobno', () => {
    expect(clausesAt(page, findQuote(page, '1 lipca 2025')!)[0]).toContain('450,00 zł netto');
    const row = clausesAt(page, findQuote(page, '2 000,00 zł')!);
    expect(row).toEqual(['A2 Wdrożenie 20.02.2025 2 000,00 zł']);
  });
});

describe('sameWording / basisClash', () => {
  it('rozpoznaje to samo sformułowanie, także gdy jedno zawiera drugie', () => {
    expect(sameWording('90,00 zł netto', 'opłata 90,00 zł netto.')).toBe(true);
    expect(sameWording('90,00 zł netto', '95,00 zł netto')).toBe(false);
    expect(sameWording('w ciągu 10 dni', 'w ciągu 10 dni roboczych')).toBe(true);
  });

  it('wskazuje sprzeczne podstawy: netto i brutto, miesiąc i rok', () => {
    expect(basisClash('cena netto', '123,00 zł brutto')).toEqual(['netto', 'brutto']);
    expect(basisClash('opłata miesięczna', '600 EUR rocznie')).toEqual(['za miesiąc', 'za rok']);
    expect(basisClash('monthly fee', 'per year')).toEqual(['za miesiąc', 'za rok']);
    expect(basisClash('cena netto', '100,00 zł netto (123,00 zł brutto)')).toBeNull();
    expect(basisClash('cena', '123,00 zł brutto')).toBeNull();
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
    expect(currencyAgrees('EUR', 730, ['Hosting 730 USD'])).toBe(false);
    expect(currencyAgrees('USD', 730, ['Hosting 730 USD'])).toBe(true);
    expect(currencyAgrees('USD', 1200, ['Total $1,200.00'])).toBe(true);
  });

  it('w cytacie z dwiema walutami przypisuje liczbie tę, która stoi przy niej', () => {
    const quote = 'Serwer 730 USD, wsparcie 4 100 EUR';
    expect([...currenciesBeside(quote, 730)]).toEqual(['USD']);
    expect(currencyAgrees('USD', 730, [quote])).toBe(true);
    expect(currencyAgrees('EUR', 4100, [quote])).toBe(true);
    expect(currencyAgrees('EUR', 730, [quote])).toBe(false);
    expect(currencyAgrees('USD', 4100, [quote])).toBe(false);
  });

  it('rozumie walutę zapisaną przed liczbą i za mnożnikiem', () => {
    expect(currencyAgrees('USD', 730, ['USD 730, EUR 4 100'])).toBe(true);
    expect(currencyAgrees('EUR', 730, ['USD 730, EUR 4 100'])).toBe(false);
    expect(currencyAgrees('PLN', 4_200_000, ['budżet 4,2 mln zł'])).toBe(true);
  });

  it('nie zgaduje, gdy przy liczbie nie ma waluty, a w cytacie są dwie', () => {
    expect(currencyAgrees('EUR', 500, ['kwota 500 (płatne w EUR lub USD)'])).toBe(false);
  });

  it('gdy cytat nie nazywa waluty, bierze ją z otoczenia', () => {
    expect(currencyAgrees('USD', 730, ['Hosting 730', ' Hosting 730 USD rocznie '])).toBe(true);
    expect(currencyAgrees('EUR', 730, ['Hosting 730', ' Hosting 730 USD rocznie '])).toBe(false);
  });

  it('z nagłówka strony przejmuje walutę tylko wtedy, gdy jest jedyna', () => {
    const row = '55,00 23% 12,65';
    const agrees = (page: string) => currencyAgrees('PLN', 55, [row, row, page]);
    expect(agrees('Faktura. Kwoty w PLN.\n55,00 23% 12,65')).toBe(true);
    expect(agrees('Kwoty w PLN lub EUR.\n55,00 23% 12,65')).toBe(false);
    expect(currencyAgrees('PLN', 55, [row, row, row, row])).toBe(false);
  });
});
