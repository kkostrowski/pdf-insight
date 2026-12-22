import type { Analysis, PageSource } from '../../shared/schema';

// Drobne funkcje zamieniające dane na tekst dla człowieka i na plik do pobrania.

/** Kwota w polskim zapisie, np. "148 200,00 zł" albo "7 250,00 €". */
export function formatAmount(value: number, currency: string): string {
  return new Intl.NumberFormat('pl-PL', { style: 'currency', currency }).format(value);
}

/** Data "2025-05-15" jako "15 maja 2025". */
export function formatDate(iso: string): string {
  return new Intl.DateTimeFormat('pl-PL', { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(`${iso}T00:00:00Z`),
  );
}

/** Opis źródła wartości, np. "Skan, s. 11". */
export function formatSource(page: number, source: PageSource): string {
  const kind = source === 'image' ? 'Skan' : source === 'mixed' ? 'Tekst i obraz' : 'Tekst';
  return `${kind}, s. ${page}`;
}

/**
 * Liczba z rzeczownikiem w polskiej odmianie: plural(1, 'strona', 'strony', 'stron') daje
 * "1 strona", dla 3 "3 strony", dla 12 "12 stron".
 */
export function plural(count: number, one: string, few: string, many: string): string {
  const lastTwo = count % 100;
  const last = count % 10;
  if (count === 1) return `1 ${one}`;
  if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) return `${count} ${few}`;
  return `${count} ${many}`;
}

/** Wynik jako sformatowany tekst JSON. Ta sama funkcja służy podglądowi i pobieraniu. */
export function toJsonText(analysis: Analysis): string {
  return JSON.stringify(analysis, null, 2);
}

/** Nazwa pobieranego pliku: "umowa.pdf" daje "umowa.json". */
export function jsonFileName(pdfName: string): string {
  return `${pdfName.replace(/\.pdf$/i, '')}.json`;
}

/**
 * Pobiera wynik jako plik .json (F-05).
 * Tworzy plik w pamięci przeglądarki, "klika" niewidoczny link do niego i sprząta po sobie.
 */
export function downloadJson(analysis: Analysis): void {
  const blob = new Blob([toJsonText(analysis)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = jsonFileName(analysis.document.fileName);
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
