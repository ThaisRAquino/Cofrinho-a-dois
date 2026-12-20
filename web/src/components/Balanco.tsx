import { useState } from 'react';
import { Link } from 'react-router-dom';
import { brl, Escolha, Grupo, nomeMes, nomeMesCurto } from '../ui';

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

/** Balanço do mês: contas fixas, cartões e gastos, sem contar nada duas vezes. */
export function Balanco({ b, vs, temParceiro }: { b: Balance; vs?: VsPrevious; temParceiro: boolean }) {
  const subiu = vs && vs.diffCents > 0;
  return (
    <section className="cartao balanco" aria-labelledby="t-balanco">
      <h2 id="t-balanco">Balanço de {nomeMes(b.month, false)}</h2>
      <div className="balanco-total">
        <span>Total do mês</span>
        <b>{brl(b.totalCents)}</b>
        {vs && vs.totalCents > 0 && (
          <small className={subiu ? 'vermelho' : 'verde'}>
            {vs.diffCents === 0
              ? `Igual a ${nomeMes(vs.month, false)}`
              : `${subiu ? '▲ subiu' : '▼ desceu'} ${brl(Math.abs(vs.diffCents))}${vs.diffPct !== null ? ` (${Math.abs(vs.diffPct).toLocaleString('pt-BR')}%)` : ''} em relação a ${nomeMes(vs.month, false)}`}
          </small>
        )}
      </div>
      <div className="balanco-linhas">
        <Linha titulo="🧾 Contas fixas" pago={b.fixas.paidCents} falta={b.fixas.pendingCents} atrasado={b.fixas.overdueCents} />
        <Linha titulo="💳 Cartões" pago={b.cartoes.paidCents} falta={b.cartoes.pendingCents} atrasado={b.cartoes.overdueCents} />
        {b.carnes.totalCents > 0 && <Linha titulo="📄 Carnês fora de Contas" pago={b.carnes.paidCents} falta={b.carnes.totalCents - b.carnes.paidCents} atrasado={0} />}
        <div className="balanco-linha">
          <b>🛒 Gastos fora do cartão</b>
          <span>
            {brl(b.avulsos.totalCents)}{' '}
            <small className="dica-suave">
              ({b.avulsos.count} gasto{b.avulsos.count === 1 ? '' : 's'}, Pix/débito/dinheiro)
            </small>
          </span>
        </div>
        {b.assinaturas.totalCents > 0 && (
          <div className="balanco-linha">
            <b>🔁 Assinaturas</b>
            <span>
              {brl(b.assinaturas.totalCents)}{' '}
              <small className="dica-suave">
                {b.assinaturas.creditCents > 0 ? `(${brl(b.assinaturas.creditCents)} no cartão, já dentro da conta do cartão)` : ''}
              </small>
            </span>
          </div>
        )}
      </div>
      {temParceiro && (
        <div className="resumo" style={{ gridTemplateColumns: '1fr 1fr', margin: '10px 0 0' }}>
          <div>
            <small>🔒 Só meu</small>
            <b>{brl(b.byScope.meuCents)}</b>
          </div>
          <div>
            <small>💜 Do casal</small>
            <b>{brl(b.byScope.casalCents)}</b>
          </div>
        </div>
      )}
      <p className="dica-suave" style={{ marginBottom: 0 }}>
        Compra no crédito entra pela conta do cartão em Contas, então não conta duas vezes.
      </p>
    </section>
  );
}

function Linha({ titulo, pago, falta, atrasado }: { titulo: string; pago: number; falta: number; atrasado: number }) {
  return (
    <div className="balanco-linha">
      <b>{titulo}</b>
      <span>
        <span className="verde">pago {brl(pago)}</span>
        {' · '}
        <span>falta {brl(falta)}</span>
        {atrasado > 0 && (
          <>
            {' · '}
            <span className="vermelho">atrasado {brl(atrasado)}</span>
          </>
        )}
      </span>
    </div>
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
    <section className="cartao previsao" aria-labelledby="t-prev">
      <h2 id="t-prev">Previsão das faturas</h2>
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
    </section>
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

/** Cartão de crédito: fatura deste mês (paga ou não) e quanto já está lançado para a do mês que vem. */
export function CartaoCredito({ c }: { c: Credit }) {
  if (c.cards.length === 0) return null;
  const faltaAgora = c.thisMonthCents - c.thisMonthPaidCents;
  return (
    <section className="cartao" aria-labelledby="t-credito">
      <h2 id="t-credito">💳 Cartão de crédito</h2>
      <div className="resumo" style={{ gridTemplateColumns: '1fr 1fr', marginBottom: 8 }}>
        <div className={faltaAgora > 0 ? '' : 'ok'}>
          <small>Fatura que vence em {nomeMes(c.month, false)}</small>
          <b>{brl(c.thisMonthCents)}</b>
          <small>{faltaAgora > 0 ? `falta pagar ${brl(faltaAgora)}` : 'tudo pago ✓'}</small>
        </div>
        <div>
          <small>Fatura atual (vence em {nomeMes(c.nextMonth, false)})</small>
          <b>{brl(c.nextMonthCents)}</b>
          <small>soma tudo que já foi lançado</small>
        </div>
      </div>
      {c.cards.map((k) => {
        const dups = k.nextMonth.items.filter((i) => i.duplicate).length;
        return (
          <Grupo key={k.cardId} id={`credito-${k.cardId}`} titulo={`💳 ${k.cardName}${dups ? ' ⚠️' : ''}`} qtd={k.nextMonth.items.length} total={k.nextMonth.launchedCents} tom={dups ? 'alerta' : undefined}>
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
      <p className="dica-suave" style={{ marginBottom: 0 }}>
        A fatura atual soma parcelas, compras no crédito e assinaturas já lançadas. Ela cresce conforme vocês registram novos gastos no cartão.{' '}
        <Link to="/conferir" className="botao-link">
          🤖 conferir cálculos ou comparar com a fatura do banco
        </Link>
      </p>
    </section>
  );
}
