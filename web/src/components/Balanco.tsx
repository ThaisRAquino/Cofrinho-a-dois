import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Barra, brl, Escolha, Grupo, nomeMes, nomeMesCurto } from '../ui';

export interface Balance {
  month: string;
  fixas: { totalCents: number; paidCents: number; pendingCents: number; overdueCents: number; count: number; paidCount: number; overdueCount: number };
  cartoes: { totalCents: number; paidCents: number; pendingCents: number; overdueCents: number; items: { billId: string; name: string; amountCents: number; paid: boolean; dueDate: string }[] };
  carnes: { totalCents: number; paidCents: number };
  avulsos: { totalCents: number; count: number };
  assinaturas: { totalCents: number; creditCents: number; outsideCents: number; count: number };
  totalCents: number;
  paidCents: number;
  pendingCents: number;
  byScope: { meuCents: number; casalCents: number };
}
export interface VsPrevious {
  month: string;
  totalCents: number;
  diffCents: number;
  diffPct: number | null;
}
export interface ForecastMonth {
  month: string;
  parcelasCents: number;
  avulsosCents: number;
  assinaturasCents: number;
  totalCents: number;
  byCard: { cardId: string; cardName: string; kind: string; parcelasCents: number; avulsosCents: number; totalCents: number }[];
  ending: { purchaseId: string; description: string; cardName: string; amountCents: number }[];
  freesCents: number;
}

const cap = (s: string) => s.replace(/^./, (c) => c.toUpperCase());

/** O número principal do mês: o que entrou, o que saiu e o que sobra. */
export function SaldoDoMes({ entradas, saidas, saldo, atrasadas, mes }: { entradas: number; saidas: number; saldo: number; atrasadas: number; mes: string }) {
  const max = Math.max(entradas, saidas, 1);
  const pct = entradas ? Math.round((saidas / entradas) * 100) : 0;
  return (
    <section className="cartao" aria-labelledby="t-saldo">
      <h2 id="t-saldo" className="rotulo-numero">
        Saldo de {nomeMes(mes, false)}
      </h2>
      <div className={`detalhe-valor ${saldo < 0 ? 'vermelho' : ''}`}>{brl(saldo)}</div>
      <div className="comparar">
        <Link to={`/entradas?mes=${mes}`} className="lin">
          <span>Entradas</span>
          <Barra pct={(entradas / max) * 100} cor="var(--sucesso)" />
          <b>{brl(entradas)}</b>
        </Link>
        <div className="lin">
          <span>Saídas</span>
          <Barra pct={(saidas / max) * 100} cor={saldo < 0 ? 'var(--erro)' : 'var(--roxo-500)'} />
          <b>{brl(saidas)}</b>
        </div>
      </div>
      {atrasadas > 0 && (
        <p className="aviso-saldo vermelho">
          <Link to={`/contas?mes=${mes}`} className="vermelho">
            ⚠️ {atrasadas === 1 ? 'Há 1 conta atrasada' : `Há ${atrasadas} contas atrasadas`}
          </Link>
        </p>
      )}
      <p className="aviso-saldo">
        {entradas === 0
          ? 'Lancem as entradas do mês para ver quanto sobra.'
          : saldo < 0
            ? 'As saídas passaram das entradas. Vale rever o que pode ser adiado.'
            : pct >= 90
              ? `As saídas usam ${pct}% das entradas. Margem apertada.`
              : `As saídas usam ${pct}% das entradas.`}
      </p>
    </section>
  );
}

/** As saídas do mês, divididas. As linhas somam exatamente o total de saídas do quadro de cima. */
export function ParaOndeFoi({ b, vs }: { b: Balance; vs: VsPrevious }) {
  const mes = `?mes=${b.month}`;
  const linhas: { titulo: string; to: string; total: number; falta?: number; atrasado?: number; extra?: string }[] = [
    { titulo: '🧾 Contas fixas', to: `/contas${mes}`, total: b.fixas.totalCents, falta: b.fixas.pendingCents, atrasado: b.fixas.overdueCents },
    { titulo: '💳 Cartões', to: `/contas${mes}`, total: b.cartoes.totalCents, falta: b.cartoes.pendingCents - b.cartoes.overdueCents, atrasado: b.cartoes.overdueCents },
    { titulo: '📄 Carnês fora de Contas', to: '/parcelas', total: b.carnes.totalCents, falta: b.carnes.totalCents - b.carnes.paidCents },
    { titulo: '🛒 Gastos', to: `/gastos${mes}`, total: b.avulsos.totalCents, extra: 'Pix, débito e dinheiro' },
    { titulo: '🔁 Assinaturas', to: '/assinaturas', total: b.assinaturas.outsideCents, extra: 'fora do cartão' },
  ].filter((l) => l.total > 0);
  if (linhas.length === 0) return null;
  return (
    <section className="cartao" aria-labelledby="t-onde">
      <h2 id="t-onde">Para onde foi</h2>
      {vs.totalCents > 0 && (
        <p className="aviso-saldo" style={{ marginTop: 0 }}>
          {vs.diffCents === 0 ? (
            `Igual a ${nomeMes(vs.month, false)}`
          ) : (
            <span className={vs.diffCents > 0 ? 'vermelho' : 'verde'}>
              {vs.diffCents > 0 ? '▲' : '▼'} {brl(Math.abs(vs.diffCents))} {vs.diffCents > 0 ? 'a mais' : 'a menos'} que em {nomeMes(vs.month, false)}
            </span>
          )}
        </p>
      )}
      <ul className="onde-foi">
        {linhas.map((l) => (
          <li key={l.titulo}>
            <Link to={l.to}>
              <span className="linha-valor">
                <b>{l.titulo}</b>
                <b>{brl(l.total)}</b>
              </span>
              <Barra pct={(l.total / b.totalCents) * 100} />
              <small>
                {l.extra ??
                  (!l.falta && !l.atrasado ? (
                    <span className="verde">tudo pago ✓</span>
                  ) : (
                    <>
                      {!!l.falta && (l.falta === l.total ? 'a pagar' : `falta ${brl(l.falta)}`)}
                      {!!l.falta && !!l.atrasado && ' · '}
                      {!!l.atrasado && <span className="vermelho">{l.atrasado === l.total ? 'atrasado' : `atrasado ${brl(l.atrasado)}`}</span>}
                    </>
                  ))}
              </small>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Agrupa meses seguidos com o mesmo valor: "out a dez R$ 149,22". */
function agrupar(meses: { month: string; cents: number; ending: ForecastMonth['ending']; freesCents: number; parcelas: number; avulsos: number }[]) {
  const out: { de: string; ate: string; cents: number; parcelas: number; avulsos: number; ending: ForecastMonth['ending']; freesCents: number }[] = [];
  for (const m of meses) {
    const last = out[out.length - 1];
    if (last && last.cents === m.cents && last.ending.length === 0 && m.avulsos === last.avulsos) {
      last.ate = m.month;
      last.ending = m.ending;
      last.freesCents = m.freesCents;
    } else out.push({ de: m.month, ate: m.month, cents: m.cents, parcelas: m.parcelas, avulsos: m.avulsos, ending: m.ending, freesCents: m.freesCents });
  }
  return out;
}

/** Previsão das faturas: quanto vai estar só de parcelas em cada mês, por cartão e no total. */
export function Previsao({ meses, compacto }: { meses: ForecastMonth[]; compacto?: boolean }) {
  const cartoes = Array.from(new Map(meses.flatMap((m) => m.byCard.map((c) => [c.cardId, c.cardName] as const))).entries());
  const [cartao, setCartao] = useState<string>('todos');
  const linhas = meses.map((m) => {
    const c = cartao === 'todos' ? null : m.byCard.find((x) => x.cardId === cartao);
    const ending = cartao === 'todos' ? m.ending : m.ending.filter((e) => e.cardName === cartoes.find(([id]) => id === cartao)?.[1]);
    return {
      month: m.month,
      cents: c ? c.totalCents : cartao === 'todos' ? m.totalCents : 0,
      parcelas: c ? c.parcelasCents : cartao === 'todos' ? m.parcelasCents : 0,
      avulsos: c ? c.avulsosCents : cartao === 'todos' ? m.avulsosCents : 0,
      ending,
      freesCents: ending.reduce((s, e) => s + e.amountCents, 0),
    };
  });
  const grupos = agrupar(linhas);
  const max = Math.max(1, ...linhas.map((l) => l.cents));
  if (meses.every((m) => m.totalCents === 0)) return null;
  return (
    <Grupo titulo="📈 Previsão das faturas" id="previsao-faturas">
      <p className="dica-suave" style={{ marginTop: 0 }}>
        Quanto já está comprometido em cada mês com parcelas{linhas.some((l) => l.avulsos) ? ' e compras à vista no crédito' : ''}. Muda sozinho quando vocês adiantam ou quitam.
      </p>
      {!compacto && cartoes.length > 1 && <Escolha label="Cartão" value={cartao} onChange={setCartao} options={[['todos', 'Todos'], ...cartoes.map(([id, n]) => [id, n] as [string, string])]} />}
      <ul className="previsao-lista">
        {(compacto ? grupos.slice(0, 6) : grupos).map((g) => (
          <li key={g.de}>
            <div className="previsao-linha">
              <span className="previsao-mes">{g.de === g.ate ? cap(nomeMesCurto(g.de)) : `${cap(nomeMesCurto(g.de))} a ${nomeMesCurto(g.ate)}`}</span>
              <span className="previsao-barra" aria-hidden>
                <span style={{ width: `${Math.max(2, Math.round((g.cents / max) * 100))}%` }} />
              </span>
              <b>{brl(g.cents)}</b>
            </div>
            {g.avulsos > 0 && (
              <small className="dica-suave">
                parcelas {brl(g.parcelas)} · à vista no crédito {brl(g.avulsos)}
              </small>
            )}
            {g.ending.length > 0 && (
              <small className="previsao-fim">
                🏁 Em {nomeMes(g.ate, false)} termina {g.ending.map((e) => e.description).join(', ')}: libera {brl(g.freesCents)} por mês
              </small>
            )}
          </li>
        ))}
      </ul>
    </Grupo>
  );
}

export interface Credit {
  month: string;
  nextMonth: string;
  thisMonthCents: number;
  thisMonthPaidCents: number;
  nextMonthCents: number;
  cards: {
    cardId: string;
    cardName: string;
    kind: string;
    thisMonth: { billCents: number | null; paid: boolean; dueDate: string | null; launchedCents: number };
    nextMonth: {
      launchedCents: number;
      parcelasCents: number;
      avulsosCents: number;
      assinaturasCents: number;
      items: { kind: 'parcela' | 'compra' | 'assinatura'; id: string; description: string; number: number | null; of: number | null; amountCents: number; source: string; duplicate: boolean }[];
    };
  }[];
}

/** Quanto já está lançado para a próxima fatura. A deste mês está em "Para onde foi" (Cartões). */
export function CartaoCredito({ c }: { c: Credit }) {
  if (c.cards.length === 0) return null;
  const um = c.cards.length === 1;
  return (
    <section className="cartao" aria-labelledby="t-credito">
      <h2 id="t-credito" className="rotulo-numero">
        💳 Próxima fatura do cartão, vence em {nomeMes(c.nextMonth, false)}
      </h2>
      <div className="detalhe-valor">{brl(c.nextMonthCents)}</div>
      {c.cards.map((k) => {
        const dups = k.nextMonth.items.filter((i) => i.duplicate).length;
        return (
          <Grupo key={k.cardId} id={`credito-${k.cardId}`} titulo={`💳 ${k.cardName}${dups ? ' ⚠️' : ''}`} qtd={k.nextMonth.items.length} total={um ? undefined : k.nextMonth.launchedCents} tom={dups ? 'alerta' : undefined}>
            <p className="dica-suave" style={{ marginTop: 0 }}>
              {cap(nomeMes(c.month, false))}:{' '}
              {k.thisMonth.billCents === null ? `${brl(k.thisMonth.launchedCents)} lançado` : `${brl(k.thisMonth.billCents)} ${k.thisMonth.paid ? '· paga ✓' : '· a pagar'}`}
            </p>
            {dups > 0 && <p className="vermelho" style={{ marginTop: 0 }}>⚠️ {dups === 2 ? 'Dois itens parecem' : `${dups} itens parecem`} lançados em dobro. Confira e apague o repetido em Parcelas ou Gastos.</p>}
            <ul className="lista">
              {k.nextMonth.items.map((i) => (
                <li key={`${i.kind}-${i.id}`} className="item">
                  <div style={{ flex: 1 }}>
                    <b className={i.duplicate ? 'vermelho' : ''}>
                      {i.duplicate ? '⚠️ ' : ''}
                      {i.description}
                    </b>
                    <br />
                    <small className="dica-suave">
                      {i.kind === 'parcela' ? `parcela ${i.number} de ${i.of}` : i.kind === 'compra' ? 'compra no crédito' : 'assinatura'} · lançado em {i.source}
                      {i.duplicate ? ' · possível duplicado' : ''}
                    </small>
                  </div>
                  <b>{brl(i.amountCents)}</b>
                </li>
              ))}
            </ul>
          </Grupo>
        );
      })}
    </section>
  );
}
