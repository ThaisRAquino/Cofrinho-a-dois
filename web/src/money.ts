/** "1.234,56" → 123456 centavos. */
export function parseMoney(s: string): number | null {
  // "1500.50" (ponto como decimal, sem vírgula) → 1500,50
  if (!s.includes(',') && /^\D*\d+\.\d{1,2}\D*$/.test(s)) s = s.replace('.', ',');
  const clean = s
    .replace(/[^\d,.-]/g, '')
    .replace(/\./g, '')
    .replace(',', '.');
  if (!clean) return null;
  const n = Number(clean);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}
const fmtCampo = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** 445000 → "4.450,00" (como aparece no campo). */
export const centsToField = (c: number | null | undefined) => (c == null ? '' : fmtCampo.format(c / 100));
/**
 * Texto novo do campo → centavos, no jeito dos apps de banco: cada número digitado entra pela direita
 * (4 → 0,04; 44 → 0,44; 445000 → 4.450,00). Colar um valor inteiro ("120" ou "350,90") vale como reais.
 */
export function maskMoney(prev: string, next: string): number | null {
  const digits = next.replace(/\D/g, '');
  if (!digits) return null;
  // Digitou ou apagou um número: entra pela direita. Qualquer outra troca (colar, preencher) vale como reais.
  const typed = Math.abs(digits.length - prev.replace(/\D/g, '').length) === 1;
  if (!typed) return parseMoney(next);
  const cents = Number(digits.replace(/^0+(?=\d)/, '').slice(0, 13));
  return cents === 0 ? null : cents;
}

