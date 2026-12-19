/** Datas sempre no fuso de São Paulo, independente de onde o servidor roda. */
export const TZ = 'America/Sao_Paulo';

const partsFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function spParts(d: Date = new Date()) {
  const p = Object.fromEntries(partsFmt.formatToParts(d).map((x) => [x.type, x.value]));
  return {
    year: Number(p.year),
    month: Number(p.month),
    day: Number(p.day),
    hour: Number(p.hour),
    minute: Number(p.minute),
  };
}

/** AAAA-MM-DD de hoje em São Paulo. */
export function spToday(d: Date = new Date()): string {
  const p = spParts(d);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/** AAAA-MM do mês atual em São Paulo. */
export function spMonth(d: Date = new Date()): string {
  return spToday(d).slice(0, 7);
}
