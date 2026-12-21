import { MAX_FILE_BYTES } from '../../shared/limits';

/**
 * Sprawdza plik przed jakąkolwiek pracą (F-01): typ albo rozszerzenie, rozmiar i sygnaturę.
 * Wystarczy typ "application/pdf" albo rozszerzenie .pdf (przy przeciąganiu typ bywa pusty),
 * ale początek pliku musi być zawsze prawdziwym nagłówkiem PDF.
 * Zwraca komunikat błędu po polsku albo null, gdy plik jest w porządku.
 */
export async function validatePdfFile(file: File): Promise<string | null> {
  const looksLikePdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
  if (!looksLikePdf) return 'To nie jest plik PDF. Wybierz plik z rozszerzeniem .pdf.';

  if (file.size === 0) return 'Plik jest pusty.';
  if (file.size > MAX_FILE_BYTES) {
    // Zaokrąglamy w górę do setnych: plik o 1 bajt za duży pokaże "10,01 MB", a nie mylące "10,0 MB".
    const megabytes = (Math.ceil((file.size / 1024 / 1024) * 100) / 100)
      .toFixed(2)
      .replace('.', ',');
    return `Plik jest za duży (${megabytes} MB). Największy dozwolony rozmiar to 10 MB.`;
  }

  // Rozszerzenie można zmienić ręcznie, więc patrzymy też na początek pliku:
  // każdy prawdziwy PDF zaczyna się od znaków "%PDF-".
  const head = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
  const signature = String.fromCharCode(...head);
  if (!signature.includes('%PDF-')) {
    return 'Ten plik ma rozszerzenie .pdf, ale nie jest dokumentem PDF.';
  }
  return null;
}
