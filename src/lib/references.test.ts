import { it, expect } from 'vitest';
import { indexReferences } from './references';
import { AnalysisSchema } from '../../shared/schema';
import { buildSpots, relatedSpots } from './targets';

const base = { entities: { organizations: ['ABC S.A.'], people: ['Anna Kowalska'] }, amounts: [] };
/** Buduje indeks dla stron podanych jako kolejne teksty (pierwszy tekst to strona 1). */
function index(...rows: string[]) {
  return indexReferences(
    base,
    rows.map((text, i) => ({ text, page: i + 1 })),
  ).references;
}
it('nazwy i inicjały zachowują stronę oraz niepewność', () => {
  const refs = index('Anna Kowalska i ABC S.A.', 'A. Kowalska', 'Annę Kowalską', 'Anna Kowalska');
  expect(refs[0].sources.map((s) => s.match)).toEqual(['literal', 'initial', 'variant', 'literal']);
  expect(refs[1].label).toBe('ABC S.A.');
});
it('pomija niejednoznaczne inicjały', () => {
  const a = {
    entities: { ...base.entities, people: ['Anna Kowalska', 'Ala Kowalska'] },
    amounts: [],
  };
  expect(indexReferences(a, [{ page: 1, text: 'A. Kowalska' }]).references).toEqual([]);
});
it('wiąże numery tylko tego samego rodzaju i zachowuje zera', () => {
  const refs = index('NIP 123-456-78-90 · KRS: 1234567890 · REGON 001234567', 'NIP: 1234567890');
  expect(refs.map((r) => [r.label, r.sources.length])).toEqual([
    ['NIP 1234567890', 2],
    ['KRS 1234567890', 1],
    ['REGON 001234567', 1],
  ]);
});
it('rozpoznaje pełny adres z kodem, ignoruje samą ulicę', () => {
  expect(index('ul. Kwiatowa 9A, 00-123 Warszawa', 'ul. Długa 4')).toHaveLength(1);
});
it('dwa jednakowe cenniki nie tworzą związku na podstawie liczby', () => {
  const refs = index('etap 1 · 2 500,00 zł', 'etap 4 · 2 500,00 zł');
  expect(refs).toHaveLength(2);
  expect(refs[0].value).toBe(2500);
  expect(refs[1].id).not.toBe(refs[0].id);
});
it('pomija procenty, wartości ze skalą i komórki bez waluty', () => {
  expect(index('99,80% 4,2 mln zł 1,250,000 USD\n[table]\n1 280,00 520,00')).toEqual([]);
});
it('oznacza pieniądze w tabeli z walutą w nagłówku jako pośredni odczyt', () => {
  const refs = index('Waluta: PLN\n[table]\nE1 31 400,00 9 420,00 21 980,00');
  expect(refs.map((r) => r.value)).toEqual([31400, 9420, 21980]);
  expect(refs.every((r) => r.sources[0].match === 'currencyHeader')).toBe(true);
});
it('wiąże trzy strony poprzez dwa sprawdzone powiązania i wspólną kwotę', () => {
  const a = AnalysisSchema.parse({
    document: {
      fileName: 'x.pdf',
      pages: 3,
      language: 'pl',
      type: 'umowa',
      title: null,
      date: null,
    },
    summary: 'Jeden. Dwa. Trzy.',
    keyPoints: ['a', 'b', 'c'],
    entities: base.entities,
    dates: [],
    keywords: [],
    findings: [],
    amounts: [1, 2].map((n) => ({
      id: 'a' + n,
      value: 200,
      currency: 'PLN',
      context: 'cena',
      quote: '200 zł',
      sourcePage: n,
      sourceType: 'text',
      verified: true,
    })),
    relations: [
      [1, 2],
      [2, 3],
    ].map(([x, y]) => ({
      id: 'p' + x,
      subject: 'cena',
      sources: [x, y].map((page) => ({ page, quote: '200 zł' })),
      related: x === 1 ? ['a1', 'a2'] : ['a2'],
    })),
    meta: {
      schemaVersion: '1.4',
      analyzedAt: '2026-12-22T00:00:00.000Z',
      model: 'test',
      durationMs: 1,
      mode: 'full',
      pagesFromImage: [],
      pagesCompared: [1, 2, 3],
      pagesNotCompared: [],
      pagesUnreadable: [],
    },
  });
  expect(relatedSpots(a, buildSpots(a), 'a1').map((r) => r.page)).toContain(3);
});

it('łączy liczbę złamaną po tysiącach i przed walutą', () => {
  const refs = index('Umowa na (318\n600,00 zł za 18 miesięcy) oraz 142 750,00\nzł netto');
  expect(refs.map((x) => x.value)).toEqual([318600, 142750]);
});

it('łączy trzy kolejne opisane kwoty tylko gdy zgadza się suma w groszach', () => {
  const amounts = [100, 23, 123].map((value, i) => ({
    id: 'a' + i,
    value,
    context: 'faktura',
    currency: 'PLN',
    verified: true,
    sourcePage: 1,
    sourceType: 'text' as const,
    contextIssue: null,
    quote: ['100 zł netto', 'VAT 23 zł', '123 zł brutto'][i],
  }));
  const pages = [{ page: 1, text: '100 zł netto, VAT 23 zł, 123 zł brutto' }];
  expect(indexReferences({ ...base, amounts }, pages).amountLinks[0].kind).toBe('netVatGross');
  expect(
    indexReferences(
      { ...base, amounts: [...amounts.slice(0, 2), { ...amounts[2], currency: 'USD' }] },
      pages,
    ).amountLinks,
  ).toHaveLength(0);
  expect(
    indexReferences(
      { ...base, amounts: [...amounts.slice(0, 2), { ...amounts[2], value: 112 }] },
      pages,
    ).amountLinks,
  ).toHaveLength(0);
});
it('ta sama cena w odrębnych etapach pozostaje rozdzielona', () => {
  const amounts = ['E1', 'E3'].map((id) => ({
    id,
    value: 500,
    context: id,
    currency: 'PLN',
    verified: true,
    sourcePage: 1,
    sourceType: 'text' as const,
    contextIssue: null,
    quote: id + ' praca 500 zł',
  }));
  const pages = [
    { page: 1, text: 'Etap netto\nE1 praca 500 zł\nE3 praca 500 zł' },
    { page: 2, text: 'Waluta: PLN\n[table]\nEtap kwota netto\nE3 500,00 400,00' },
  ];
  const links = indexReferences({ ...base, amounts }, pages).amountLinks;
  expect(links).toHaveLength(1);
  expect(links[0].ids[0]).toBe('E3');
});

it('wiąże sumy tabel dopiero po uzgodnieniu co najmniej dwóch różnych etapów', () => {
  const amounts = ['E1', 'E2', 'Razem'].map((id, i) => ({
    id,
    value: [500, 400, 900][i],
    context: id,
    currency: 'PLN',
    verified: true,
    sourcePage: 1,
    sourceType: 'text' as const,
    contextIssue: null,
    quote: id + ' ' + [500, 400, 900][i] + ' zł',
  }));
  const pages = [
    { page: 1, text: 'Etap netto\nE1 500 zł\nE2 400 zł\nRazem 900 zł' },
    {
      page: 2,
      text: 'Waluta: PLN\n[table]\nEtap kwota netto\nE1 500,00 400,00\nE2 400,00 300,00\nRazem 900,00 700,00',
    },
  ];
  expect(indexReferences({ ...base, amounts }, pages).amountLinks).toHaveLength(3);
  pages[1].text = pages[1].text.replace('E2 400', 'E3 400');
  expect(indexReferences({ ...base, amounts }, pages).amountLinks).toHaveLength(1);
});
