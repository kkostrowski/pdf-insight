import { describe, expect, it } from 'vitest';
import { MAX_FILE_BYTES } from '../../shared/limits';
import { validatePdfFile } from './validateFile';

/** Tworzy plik o podanej treści początkowej i rozmiarze. */
function makeFile(name: string, head: string, size = head.length, type = 'application/pdf'): File {
  const bytes = new Uint8Array(size);
  bytes.set(new TextEncoder().encode(head));
  return new File([bytes], name, { type });
}

describe('validatePdfFile', () => {
  it('przyjmuje prawdziwy PDF', async () => {
    expect(await validatePdfFile(makeFile('umowa.pdf', '%PDF-1.4\n'))).toBeNull();
  });

  it('przyjmuje PDF bez typu MIME (zdarza się przy przeciąganiu)', async () => {
    expect(await validatePdfFile(makeFile('UMOWA.PDF', '%PDF-1.7\n', 20, ''))).toBeNull();
  });

  it('odrzuca plik innego typu', async () => {
    expect(await validatePdfFile(makeFile('zdjecie.png', '\x89PNG', 10, 'image/png'))).toContain(
      'nie jest plik PDF',
    );
  });

  it('odrzuca obcy plik z rozszerzeniem .pdf', async () => {
    expect(await validatePdfFile(makeFile('udawany.pdf', 'PK\x03\x04 to jest zip'))).toContain(
      'nie jest dokumentem PDF',
    );
  });

  it('pilnuje granicy 10 MB', async () => {
    expect(await validatePdfFile(makeFile('granica.pdf', '%PDF-1.4\n', MAX_FILE_BYTES))).toBeNull();
    // Plik o 1 bajt za duży: komunikat nie może pokazywać mylącego "10,0 MB".
    const tooBig = await validatePdfFile(makeFile('za-duzy.pdf', '%PDF-1.4\n', MAX_FILE_BYTES + 1));
    expect(tooBig).toContain('(10,01 MB)');
    expect(tooBig).toContain('to 10 MB');
  });

  it('odrzuca pusty plik', async () => {
    expect(await validatePdfFile(makeFile('pusty.pdf', '', 0))).toContain('pusty');
  });
});
