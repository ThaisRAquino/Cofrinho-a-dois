import type { InvoiceItem } from './invoiceItems';
import { normText } from './invoiceItems';

export interface StatementLine {
  date: string;
  title: string;
  amountCents: number;
  number: number | null;
  of: number | null;
}

/** Divide uma linha de CSV respeitando aspas. */
function cells(line: string, sep: string) {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (q && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else q = !q;
    } else if (ch === sep && !q) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out.map((c) => c.trim());
}

/** "1.234,56", "- 39,90", "59.12", "R$ 10,00" → centavos. */
export function parseAmount(raw: string): number | null {
  let s = raw.replace(/R\$|\s/g, '');
  if (!s) return null;
  const neg = s.startsWith('-') || (s.startsWith('(') && s.endsWith(')'));
  s = s.replace(/[-()+]/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100) * (neg ? -1 : 1);
}

/** "03/12/2026" ou "2026-12-03" → "2026-12-03". */
function parseDate(raw: string) {
  const br = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : '';
}

const parcelOf = (title: string) => {
  const m = title.match(/(\d{1,3})\s*\/\s*(\d{1,3})(?!.*\d\s*\/\s*\d)/);
  if (!m) return { number: null, of: null };
  const number = Number(m[1]);
  const of = Number(m[2]);
  return number >= 1 && of >= 2 && number <= of ? { number, of } : { number: null, of: null };
};

/**
 * Lê o CSV da fatura (Nubank: date,title,amount; também aceita data;descrição;valor).
 * Pagamentos da fatura anterior ficam de fora.
 */
export function parseStatement(text: string): { lines: StatementLine[]; payments: number } {
  const rows = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  if (rows.length < 2) return { lines: [], payments: 0 };
  const sep = (rows[0].match(/;/g)?.length ?? 0) > (rows[0].match(/,/g)?.length ?? 0) ? ';' : ',';
  const head = cells(rows[0], sep).map(normText);
  const col = (...names: string[]) => head.findIndex((h) => names.some((n) => h.includes(n)));
  const iDate = col('date', 'data');
  const iTitle = col('title', 'descri', 'estabelecimento', 'lancamento', 'historico');
  const iAmount = col('amount', 'valor');
  if (iDate < 0 || iTitle < 0 || iAmount < 0) throw new Error('Não reconheci as colunas do arquivo. Ele precisa ter data, descrição e valor.');
  const lines: StatementLine[] = [];
  let payments = 0;
  for (const r of rows.slice(1)) {
    const c = cells(r, sep);
    const amountCents = parseAmount(c[iAmount] ?? '');
    const title = c[iTitle] ?? '';
    if (amountCents === null || !title) continue;
    if (/pagamento recebido|pagamento de fatura|pagamento efetuado/i.test(title)) {
      payments += amountCents;
      continue;
    }
    lines.push({ date: parseDate(c[iDate] ?? ''), title, amountCents, ...parcelOf(title) });
  }
  return { lines, payments };
}

export interface Comparison {
  statementTotalCents: number;
  systemTotalCents: number;
  diffCents: number;
  matched: { item: InvoiceItem; line: StatementLine; note: string | null }[];
  extraInSystem: InvoiceItem[];
  missingInSystem: StatementLine[];
  credits: StatementLine[];
}

/** Casa cada item lançado com uma linha do extrato: primeiro valor e parcela iguais, depois só valor, depois diferença de centavos. */
export function compareStatement(items: InvoiceItem[], lines: StatementLine[]): Comparison {
  let charges = lines.filter((l) => l.amountCents > 0);
  const credits = lines.filter((l) => l.amountCents < 0);
  // Estorno que devolve uma compra da mesma fatura: os dois se anulam e ficam de fora da comparação.
  const words = (t: string) => new Set(normText(t).split(/[^a-z0-9]+/).filter((w) => w.length > 3 && !['estorno', 'compra', 'credito'].includes(w)));
  for (const c of credits) {
    const ws = words(c.title);
    const same = charges.filter((x) => x.amountCents === -c.amountCents);
    const pick = same.find((x) => [...words(x.title)].some((w) => ws.has(w))) ?? same[0];
    if (pick) {
      charges = charges.filter((x) => x !== pick);
      c.title = `${c.title} (anula: ${pick.title})`;
      c.amountCents = 0;
    }
  }
  const freeItems = new Set(items);
  const freeLines = new Set(charges);
  const matched: Comparison['matched'] = [];
  const pass = (ok: (i: InvoiceItem, l: StatementLine) => boolean) => {
    for (const i of [...freeItems]) {
      const l = [...freeLines].find((x) => ok(i, x));
      if (!l) continue;
      freeItems.delete(i);
      freeLines.delete(l);
      let note: string | null = null;
      if (i.amountCents !== l.amountCents) note = `valor no extrato ${(l.amountCents / 100).toFixed(2).replace('.', ',')}`;
      if (i.kind === 'parcela' && l.of && (i.number !== l.number || i.of !== l.of)) note = `no extrato é a parcela ${l.number}/${l.of}; no sistema, ${i.number}/${i.of}`;
      matched.push({ item: i, line: l, note });
    }
  };
  pass((i, l) => i.amountCents === l.amountCents && i.number === l.number && i.of === l.of);
  pass((i, l) => i.amountCents === l.amountCents);
  pass((i, l) => Math.abs(i.amountCents - l.amountCents) <= 3);
  const statementTotalCents = charges.reduce((s, l) => s + l.amountCents, 0) + credits.reduce((s, l) => s + l.amountCents, 0);
  const systemTotalCents = items.reduce((s, i) => s + i.amountCents, 0);
  return {
    statementTotalCents,
    systemTotalCents,
    diffCents: systemTotalCents - statementTotalCents,
    matched,
    extraInSystem: [...freeItems],
    missingInSystem: [...freeLines],
    credits,
  };
}
