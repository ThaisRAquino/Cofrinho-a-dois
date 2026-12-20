import { Link, useOutletContext } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { get } from '../api';
import { useMe } from '../hooks';
import { InstallApp } from '../components/InstallApp';
import { Avatar } from '../components/Avatar';
import { Balanco, CartaoCredito, Previsao, type Balance, type Credit, type ForecastMonth, type VsPrevious } from '../components/Balanco';
import { Barra, brl, CATEGORIAS, diaMes, diasAte, mesAtual, nomeMes, nomeMesCurto } from '../ui';

interface Dashboard {
  month: string;
  incomeCents: number;
  incomeByPerson: Record<string, number>;
  outCents: number;
  balanceCents: number;
  paidCents: number;
  pendingCents: number;
  bills: {
    totalCents: number;
    paidCents: number;
    pendingCents: number;
    count: number;
    paidCount: number;
    overdue: { id: string; name: string; amountCents: number; dueDate: string }[];
    next: { id: string; name: string; amountCents: number; dueDate: string; status: string }[];
  };
  invoices: { cardId: string; cardName: string; totalCents: number; dueDate: string; paidAt: string | null; inBills: boolean }[];
  invoiceTotalCents: number;
  expensesOutsideCardCents: number;
  expensesTotalCents: number;
  topExpenses: { id: string; description: string; amountCents: number; date: string; category: string }[];
  endingSoon: { id: string; description: string; cardName: string; lastMonth: string; currentNumber: number | null; installments: number; amountCents: number | null; monthsLeft: number }[];
  activeInstallments: number;
  goals: { id: string; name: string; emoji: string; targetCents: number; savedCents: number; percent: number }[];
  message: { tone: 'alerta' | 'atencao' | 'neutro' | 'positivo'; text: string };
  balance: Balance;
  vsPrevious: VsPrevious;
  forecast: ForecastMonth[];
  credit: Credit;
}

const MODULOS = [
  ['/contas', '🧾', 'Contas do mês', 'Vencimentos e comprovantes'],
  ['/gastos', '🛒', 'Gastos', 'Com foto da notinha'],
  ['/metas', '🪙', 'Metas', 'Desafio dos quadradinhos'],
  ['/parcelas', '💳', 'Parcelas', 'Em qual parcela e quando acaba'],
  ['/entradas', '💰', 'Entradas', 'Salários e extras'],
  ['/lembretes', '⏰', 'Lembretes', 'Avisos nos dias escolhidos'],
] as const;

export function Home() {
  const me = useMe().data!;
  const { live } = useOutletContext<{ live: boolean }>();
  const mes = mesAtual();
  const q = useQuery({ queryKey: ['dashboard', mes], queryFn: () => get<Dashboard>(`/api/dashboard?month=${mes}`) });
  const d = q.data;

  return (
    <>
      <header className="topo">
        <div>
          <div className="ola">Oi,</div>
          <div className="nome">{me.user.displayName} 💜</div>
          <span className={`vivo ${live ? 'on' : ''}`} aria-live="polite">
            <span className="ponto" aria-hidden />
            {live ? 'Sincronizado ao vivo' : 'Conectando...'}
          </span>
        </div>
        <div className="dupla">
          <Avatar person={me.user} size={56} />
          {me.partner && <Avatar person={me.partner} size={56} />}
        </div>
      </header>

      {me.partner && (
        <section className="cartao suave" style={{ padding: '12px 16px' }}>
          Você e <b style={{ color: me.partner.color }}>{me.partner.displayName}</b> estão conectados. O que um fizer aparece na hora no celular do outro.
        </section>
      )}

      <InstallApp compact />

      {d && (
        <>
          <div className={`painel-msg ${d.message.tone === 'alerta' ? 'alerta-forte' : d.message.tone}`} role="status">
            <b>{nomeMes(d.month).replace(/^./, (c) => c.toUpperCase())}</b>
            <br />
            {d.message.text}
          </div>

          <Balanco b={d.balance} vs={d.vsPrevious} temParceiro={!!me.partner} />

          <CartaoCredito c={d.credit} />

          <section className="cartao" aria-labelledby="t-mes">
            <h2 id="t-mes">Entradas x saídas</h2>
            <Comparar d={d} />
            <div className="detalhe-linha">
              <span>Saldo do mês</span>
              <b className={d.balanceCents < 0 ? 'vermelho' : 'verde'}>{brl(d.balanceCents)}</b>
            </div>
            {me.partner && d.incomeCents > 0 && (
              <p className="dica-suave" style={{ marginBottom: 0 }}>
                Entradas: {[me.user, me.partner].map((p) => `${p.displayName} ${brl(d.incomeByPerson[p.id] ?? 0)}`).join(' · ')}
              </p>
            )}
            <p className="dica-suave" style={{ marginBottom: 0 }}>
              Saídas = contas do mês {brl(d.bills.totalCents)}
              {d.invoiceTotalCents > 0 && ` + faturas fora das contas ${brl(d.invoiceTotalCents)}`} + gastos fora do cartão {brl(d.expensesOutsideCardCents)}.
            </p>
          </section>

          <section className="cartao" aria-labelledby="t-pago">
            <div className="titulo-cartao">
              <h2 id="t-pago">Pago x a pagar</h2>
              <Link to="/contas" className="botao-link">
                ver contas
              </Link>
            </div>
            <Barra pct={d.paidCents + d.pendingCents ? (d.paidCents / (d.paidCents + d.pendingCents)) * 100 : 0} cor="var(--sucesso)" />
            <div className="resumo" style={{ gridTemplateColumns: '1fr 1fr', marginTop: 10, marginBottom: 0 }}>
              <div className="ok">
                <small>Já pago</small>
                <b>{brl(d.paidCents)}</b>
              </div>
              <div className={d.pendingCents ? 'ruim' : ''}>
                <small>Falta pagar</small>
                <b>{brl(d.pendingCents)}</b>
              </div>
            </div>
            {d.bills.overdue.length > 0 && (
              <ul className="lista">
                {d.bills.overdue.map((b) => (
                  <li key={b.id}>
                    <Link to={`/contas?conta=${b.id}`} className="vermelho" style={{ flex: 1 }}>
                      ⚠️ {b.name} · atrasada desde {diaMes(b.dueDate)}
                    </Link>
                    <b className="vermelho">{brl(b.amountCents)}</b>
                  </li>
                ))}
              </ul>
            )}
            {d.bills.next.length > 0 && (
              <>
                <h3 className="grupo-titulo" style={{ margin: '14px 0 0' }}>
                  Próximos vencimentos
                </h3>
                <ul className="lista">
                  {d.bills.next.map((b) => (
                    <li key={b.id}>
                      <Link to={`/contas?conta=${b.id}`} style={{ flex: 1 }}>
                        {b.name}
                      </Link>
                      <span className="quando">{diasAte(b.dueDate) === 0 ? 'hoje' : diaMes(b.dueDate)}</span>
                      <b>{brl(b.amountCents)}</b>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>

          <Previsao meses={d.forecast} compacto />
          {d.forecast.some((f) => f.totalCents > 0) && (
            <p style={{ marginTop: -6, textAlign: 'right' }}>
              <Link to="/parcelas" className="botao-link">
                ver previsão completa por cartão
              </Link>
            </p>
          )}

          {d.topExpenses.length > 0 && (
            <section className="cartao" aria-labelledby="t-maiores">
              <div className="titulo-cartao">
                <h2 id="t-maiores">Maiores gastos do mês</h2>
                <Link to="/gastos" className="botao-link">
                  ver gastos
                </Link>
              </div>
              {d.topExpenses.map((e) => (
                <div className="gasto-grande" key={e.id}>
                  <span>
                    {CATEGORIAS[e.category]?.[0]} {e.description} <small className="quando">{diaMes(e.date)}</small>
                  </span>
                  <b>{brl(e.amountCents)}</b>
                </div>
              ))}
            </section>
          )}

          {d.endingSoon.length > 0 && (
            <section className="cartao" aria-labelledby="t-parc">
              <div className="titulo-cartao">
                <h2 id="t-parc">Parcelas terminando</h2>
                <Link to="/parcelas" className="botao-link">
                  ver todas
                </Link>
              </div>
              <ul className="lista">
                {d.endingSoon.map((p) => (
                  <li key={p.id}>
                    <span aria-hidden>🏁</span>
                    <span style={{ flex: 1 }}>
                      {p.description}
                      <br />
                      <small className="quando">
                        {p.cardName} · {p.lastMonth === d.month ? 'última parcela este mês' : `termina em ${nomeMesCurto(p.lastMonth)}`}
                        {p.currentNumber && ` (${p.currentNumber}/${p.installments})`}
                      </small>
                    </span>
                    {p.amountCents != null && <b className="verde">{brl(p.amountCents)}</b>}
                  </li>
                ))}
              </ul>
              <p className="dica-suave" style={{ marginBottom: 0 }}>
                Esses valores deixam de sair do orçamento em breve.
              </p>
            </section>
          )}

          {d.goals.length > 0 && (
            <section className="cartao" aria-labelledby="t-metas">
              <div className="titulo-cartao">
                <h2 id="t-metas">Metas</h2>
                <Link to="/metas" className="botao-link">
                  ver metas
                </Link>
              </div>
              {d.goals.map((g) => (
                <Link key={g.id} to={`/metas/${g.id}`} style={{ display: 'block', textDecoration: 'none', color: 'inherit', marginBottom: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 15, marginBottom: 4 }}>
                    <span>
                      {g.emoji} {g.name}
                    </span>
                    <span>
                      {brl(g.savedCents)} · <b>{g.percent}%</b>
                    </span>
                  </div>
                  <Barra pct={g.percent} />
                </Link>
              ))}
            </section>
          )}
        </>
      )}

      <div className="modulos">
        {MODULOS.map(([to, e, t, s]) => (
          <Link className="modulo" key={to} to={to}>
            <span className="emoji" aria-hidden>
              {e}
            </span>
            <span className="titulo">{t}</span>
            <span className="sub">{s}</span>
          </Link>
        ))}
      </div>
    </>
  );
}

function Comparar({ d }: { d: Dashboard }) {
  const max = Math.max(d.incomeCents, d.outCents, 1);
  return (
    <div className="comparar">
      <div className="lin">
        <span>Entradas</span>
        <Barra pct={(d.incomeCents / max) * 100} cor="var(--sucesso)" />
        <b className="verde">{brl(d.incomeCents)}</b>
      </div>
      <div className="lin">
        <span>Saídas</span>
        <Barra pct={(d.outCents / max) * 100} cor={d.outCents > d.incomeCents ? 'var(--erro)' : 'var(--roxo-500)'} />
        <b className={d.outCents > d.incomeCents ? 'vermelho' : ''}>{brl(d.outCents)}</b>
      </div>
    </div>
  );
}
