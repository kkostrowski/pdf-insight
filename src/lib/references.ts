import type { Analysis } from '../../shared/schema';
import { hasNumber, findQuotes } from './verify';

type Reference = NonNullable<Analysis['references']>[number];
type Source = Reference['sources'][number];
/** Sprowadza tekst do postaci do porównań: jednolite znaki, małe litery, pojedyncze spacje. */
const fold = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
/** Zamienia nazwę na bezpieczny wzorzec wyszukiwania (znaki specjalne dosłownie, dowolne odstępy). */
const escape = (s: string) => s.replace(/[.*+?^\x24{}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');

// Ostrożne warianty polskich imion i nazwisk. Np. Annę, Marka, Pawła, Zielińskiego.
// To wskazówki do sprawdzenia, nigdy uwierzytelnienie podpisu.
function declined(s: string) {
  if (/(ska|cka|dzka)$/i.test(s)) return [s.slice(0, -1) + 'ą'];
  if (s.endsWith('a')) return [s.slice(0, -1) + 'ę', s.slice(0, -1) + 'y'];
  if (s.endsWith('ek')) return [s.slice(0, -2) + 'ka'];
  if (s.endsWith('eł')) return [s.slice(0, -2) + 'ła'];
  if (/(ski|cki|dzki)$/i.test(s)) return [s + 'ego'];
  return [s + 'a'];
}
/**
 * Dla osoby "Imię Nazwisko" zwraca formy odmienione oraz zapis z inicjałem ("A. Nazwisko").
 * Inicjał dodajemy tylko wtedy, gdy pasuje do dokładnie jednej osoby z listy.
 */
function variants(name: string, people: string[]) {
  const words = name.split(/\s+/);
  if (words.length !== 2) return [];
  const [first, last] = words;
  const options = declined(first).flatMap((f) =>
    [last, ...declined(last)].map((l) => ({ text: f + ' ' + l, match: 'variant' as const })),
  );
  if (
    people.filter((p) => fold(p).startsWith(fold(first[0])) && fold(p).endsWith(' ' + fold(last)))
      .length === 1
  )
    return [...options, { text: first[0] + '. ' + last, match: 'initial' as const }];
  return options;
}

const idPattern =
  /(?<![\p{L}\d])(NIP|KRS|REGON)\s*[:.]?\s*(?:PL\s*)?(\d(?:[ -]?\d){8,13})(?!\d)/giu;
const addressPattern =
  /(?<!\p{L})(?:ul\.|al\.|pl\.|ulica|aleja|plac)[ \t]+[\p{L}\d .’'-]{1,65}?\s+\d{1,5}\p{L}?(?:\/\d+)?[ ,]+\d{2}-\d{3}[ \t]+[\p{Lu}][\p{L}-]*(?: [\p{Lu}][\p{L}-]*){0,2}/gu;
// Jawna waluta albo polska tabela z jednoznacznym nagłówkiem „Waluta”.
// Nie interpretujemy skrótów skali, numerów dokumentu ani samych procentów.
const price =
  /(?<![\p{L}\d.,/+-])(\d{1,3}(?:[ \t]\d{3})+|\d+)([,.]\d{1,2})?[ \t]*(zł|PLN|EUR|USD|GBP|CHF)(?!\p{L})/giu;
const cell =
  /(?<![\p{L}\d.,/+-])(\d{1,3}(?: \d{3})+|\d+)(,\d{2})(?![\d%]|\s*(?:zł|PLN|EUR|USD|GBP|CHF|%|mln|tys|mld))/giu;

/** Dane po odrzuceniu niewidocznego tekstu. Nie czytamy surowej warstwy PDF ponownie.
 * Zachowujemy osobno dodatkowe zapisy pieniężne, bez przypisywania im znaczenia przez model. */
export function indexReferences(
  a: Pick<Analysis, 'entities' | 'amounts'>,
  pages: { page: number; text: string }[],
) {
  const groups = new Map<string, Reference>();
  const { people, organizations } = a.entities;
  const names = [
    ...people.map((label) => ({ label, kind: 'person' as const })),
    ...organizations.map((label) => ({ label, kind: 'organization' as const })),
  ];
  const terms = new Map<
    string,
    { kind: Reference['kind']; label: string; match: Source['match'] }
  >();
  const maxNames = 200;
  for (const item of names.slice(0, maxNames)) {
    const s = fold(item.label);
    if (s.length < 2 || s.length > 160) continue;
    if (item.kind === 'person')
      for (const v of variants(item.label, people))
        terms.set(fold(v.text), { ...item, match: v.match });
  }
  for (const item of names.slice(0, maxNames)) {
    const s = fold(item.label);
    if (s.length >= 2 && s.length <= 160) terms.set(s, { ...item, match: 'literal' });
  }
  const namesRx = terms.size
    ? new RegExp(
        '(?<![\\p{L}\\d@])(?:' +
          [...terms.keys()]
            .sort((a, b) => b.length - a.length)
            .map(escape)
            .join('|') +
          ')(?![\\p{L}\\d@])',
        'giu',
      )
    : null;
  let count = 0,
    limited = names.length > maxNames;
  for (const page of pages) {
    const text = page.text.normalize('NFKC');
    const seen = new Map<string, number>();
    let onPage = 0;
    /** Dopisuje jedno wystąpienie do grupy (osoba, firma, numer, adres albo kwota) i pilnuje limitów. */
    function add(
      kind: Reference['kind'],
      label: string,
      quote: string,
      match: Source['match'] = 'literal',
      money?: { value: number; currency: string; excerpt: string },
    ) {
      if (count >= 1000 || onPage >= 100) {
        limited = true;
        return;
      }
      const key = kind + ':' + (money ? String(count) : fold(label));
      const group = groups.get(key) ?? {
        kind,
        label,
        id: 'ref' + (groups.size + 1),
        sources: [] as Source[],
        ...(money ? { value: money.value, currency: money.currency } : {}),
      };
      const token = fold(quote);
      const occurrence = seen.get(token) ?? 0;
      seen.set(token, occurrence + 1);
      group.sources.push({
        page: page.page,
        quote,
        match,
        occurrence,
        ...(money ? { excerpt: money.excerpt } : {}),
      });
      groups.set(key, group);
      count++;
      onPage++;
    }
    if (namesRx)
      for (const m of text.matchAll(namesRx)) {
        const item = terms.get(fold(m[0]));
        if (item) add(item.kind, item.label, m[0], item.match);
      }
    for (const m of text.matchAll(idPattern)) {
      const kind = m[1].toUpperCase() as 'NIP' | 'KRS' | 'REGON';
      const digits = m[2].replace(/\D/g, '');
      if (kind === 'REGON' ? [9, 14].includes(digits.length) : digits.length === 10)
        add(kind, kind + ' ' + digits, m[0]);
    }
    for (const m of text.matchAll(addressPattern)) add('address', m[0], m[0]);
    const currencies = [...text.matchAll(/\bWaluta\s*:\s*(PLN|EUR|USD|GBP|CHF)\b/giu)];
    const header = currencies.length === 1 ? currencies[0][1].toUpperCase() : null;
    const covered = a.amounts.filter((f) => f.verified && f.sourcePage === page.page);
    // Kwota bywa złamana po grupie tysięcy lub tuż przed walutą.
    // Nie wolno traktować samej końcówki (np. 600 z „318\\n600,00 zł”) jako kwoty.
    const lines = text
      .replace(
        /(\d)[ \t]*\r?\n[ \t]*(?=\d{3}(?:[.,]\d{1,2})?[ \t]+(?:zł|PLN|EUR|USD|GBP|CHF)(?!\p{L}))/giu,
        '$1 ',
      )
      .replace(/(\d)[ \t]*\r?\n[ \t]*(?=(?:zł|PLN|EUR|USD|GBP|CHF)(?!\p{L}))/giu, '$1 ')
      .split('\n');
    let table = false;
    for (const raw of lines) {
      const line = raw.trim();
      if (/^\[table\]/i.test(line)) table = true;
      else if (/^(?:#|\[)/.test(line)) table = false;
      const cells = table && header ? [...line.matchAll(cell)] : [];
      for (const m of [...line.matchAll(price), ...(cells.length >= 2 ? cells : [])]) {
        if (onPage >= 100 || count >= 1000) {
          limited = true;
          break;
        }
        const before = line.slice(0, m.index);
        // Nie wycinaj końcówki liczby złożonej ani ujemnej wartości bez znaku.
        if (/(?:[-−+]|[\d][.,]\d{3})\s*$/u.test(before)) continue;
        const value = Number(m[1].replace(/\s/g, '') + (m[2]?.replace(',', '.') ?? ''));
        const currency = m[3]?.toLowerCase() === 'zł' ? 'PLN' : (m[3]?.toUpperCase() ?? header);
        if (!currency || !Number.isFinite(value) || value > Number.MAX_SAFE_INTEGER) continue;
        const index = covered.findIndex(
          (f) => f.value === value && f.currency === currency && hasNumber(f.quote, value),
        );
        if (index >= 0) {
          covered.splice(index, 1);
          const token = fold(m[0]);
          seen.set(token, (seen.get(token) ?? 0) + 1);
          continue;
        }
        const excerpt = line.slice(Math.max(0, m.index - 94), m.index + m[0].length + 46);
        add(
          'amount',
          m[3] ? m[0] : m[0] + ' ' + currency,
          m[0],
          m[3] ? 'literal' : 'currencyHeader',
          { value, currency, excerpt },
        );
      }
    }
  }
  const references = [...groups.values()];
  const amountLinks = financialLinks(a.amounts, references, pages);
  return { references, referencesLimited: limited, amountLinks };
}

/** Dowodem jest ten sam kod etapu przy kwocie w dwóch tabelach albo jawnie
 * opisana i zgodna arytmetycznie trójka netto, VAT i brutto. */
function financialLinks(
  amounts: Analysis['amounts'],
  refs: Reference[],
  pages: { page: number; text: string }[],
) {
  const links: NonNullable<Analysis['amountLinks']> = [];
  const confirmed = amounts.filter((a) => a.verified && a.id && a.quote);
  for (const page of pages) {
    const text = page.text.normalize('NFKC');
    const facts = confirmed.filter((a) => a.sourcePage === page.page);
    if (facts.length < 3 || !/\bVAT\b/i.test(text)) continue;
    const positions = facts
      .flatMap((a) => {
        const matches = findQuotes(text, a.quote);
        return matches.length === 1 ? [{ a, ...matches[0] }] : [];
      })
      .sort((a, b) => a.start - b.start);
    for (let i = 2; i < positions.length; i++) {
      const [net, tax, total] = positions.slice(i - 2, i + 1);
      if (net.end > tax.start || tax.end > total.start || total.end - net.start > 380) continue;
      if (net.a.currency !== tax.a.currency || total.a.currency !== net.a.currency) continue;
      if (
        !/\bnetto\b/i.test(net.a.quote) ||
        !/\bVAT\b/i.test(tax.a.quote) ||
        !/\bbrutto\b/i.test(total.a.quote)
      )
        continue;
      const cents = [net, tax, total].map((m) => Math.round(m.a.value * 100));
      if (!cents.every((n) => Number.isSafeInteger(n) && n > 0) || cents[0] + cents[1] !== cents[2])
        continue;
      links.push({
        kind: 'netVatGross',
        label: 'Netto + VAT = brutto',
        ids: [net.a.id, tax.a.id, total.a.id],
      });
    }
  }
  for (const r of refs) {
    const src = r.sources[0];
    if (r.kind !== 'amount' || src.match !== 'currencyHeader' || !src.excerpt) continue;
    const code = /^([A-Z]{1,3}\d{1,4})\s+/.exec(src.excerpt)?.[1];
    if (!code || !src.excerpt.startsWith(code + ' ' + src.quote)) continue;
    const matching = confirmed.filter(
      (a) =>
        a.sourcePage !== src.page &&
        a.currency === r.currency &&
        a.value === r.value &&
        a.quote.startsWith(code + ' '),
    );
    if (matching.length !== 1) continue;
    const sourcePages = pages.filter(
      (p) => p.page === matching[0].sourcePage || p.page === src.page,
    );
    if (
      sourcePages.length !== 2 ||
      !sourcePages.every((p) => /\betap\b[^\n]{0,130}\bnetto\b/i.test(p.text))
    )
      continue;
    links.push({
      kind: 'stage',
      label: 'Możliwy związek · etap ' + code + ', ta sama wartość i waluta',
      ids: [matching[0].id, r.id],
    });
  }
  // „Razem” w obu tabelach łączymy dopiero, gdy kilka rozpoznanych
  // etapów na tych samych dwóch stronach sumuje się do podanej kwoty.
  const stages = links
    .filter((link) => link.kind === 'stage')
    .flatMap((link) => {
      const f = confirmed.find((a) => a.id === link.ids[0]);
      const r = refs.find((item) => item.id === link.ids[1]);
      return f && r ? [{ f, r }] : [];
    });
  for (const total of refs) {
    const src = total.sources[0];
    if (
      src.match !== 'currencyHeader' ||
      !src.excerpt?.startsWith('Razem ' + src.quote) ||
      !total.value
    )
      continue;
    const group = stages.filter(
      (s) => s.r.sources[0].page === src.page && s.f.currency === total.currency,
    );
    if (
      group.length < 2 ||
      new Set(group.map((s) => s.f.quote.split(' ')[0])).size !== group.length
    )
      continue;
    const origin = group[0].f.sourcePage;
    const sum = group.reduce((n, s) => n + Math.round(s.f.value * 100), 0);
    if (
      group.some((s) => s.f.sourcePage !== origin) ||
      !Number.isSafeInteger(sum) ||
      sum !== Math.round(total.value * 100)
    )
      continue;
    const candidates = confirmed.filter(
      (a) =>
        a.sourcePage === origin &&
        a.currency === total.currency &&
        a.value === total.value &&
        /^Razem\s/i.test(a.quote),
    );
    if (candidates.length === 1)
      links.push({
        kind: 'stage',
        label: 'Zgodna suma etapów w dwóch tabelach',
        ids: [candidates[0].id, total.id],
      });
  }
  return links;
}
