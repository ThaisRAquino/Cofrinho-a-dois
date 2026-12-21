import { corNome } from '../theme';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { get } from '../api';
import { useMe } from '../hooks';
import { Loading } from '../components/Layout';
import { CartaoCredito, SaldoDoMes, ParaOndeFoi, type Balance, type Credit, type ForecastMonth, type VsPrevious } from '../components/Balanco';
import { brl, Cabecalho, CATEGORIAS, diaMes, Grupo, SeletorMes, useMes } from '../ui';

export interface Dashboard {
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
    /** Falta pagar: deste mês e atrasadas de meses anteriores. */
    toPay: { id: string; month: string; name: string; amountCents: number; dueDate: string; status: string }[];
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

/**
 * Resumo do dinheiro no mês. Cada número aparece uma vez só: vencimentos ficam em Contas,
 * parcelas acabando em Parcelas e o andamento das metas em Metas.
 */
export function Finance() {
  const me = useMe().data!;
  const [mes, setMes] = useMes();
  const q = useQuery({ queryKey: ['dashboard', mes], queryFn: () => get<Dashboard>(`/api/dashboard?month=${mes}`) });
  const d = q.data;

  return (
    <>
      <Cabecalho titulo="Finanças" sub="O mês de vocês em números" />
      <SeletorMes mes={mes} onChange={setMes} />
      {q.isLoading && <Loading />}
      {d && (
        <>
          <SaldoDoMes entradas={d.incomeCents} saidas={d.outCents} saldo={d.balanceCents} atrasadas={d.bills.overdue.length} mes={d.month} />
          <ParaOndeFoi b={d.balance} vs={d.vsPrevious} />
          <CartaoCredito c={d.credit} />
          {d.topExpenses.length > 0 && (
            <Grupo titulo="🔎 Maiores gastos do mês" id="maiores-gastos">
              {d.topExpenses.map((e) => (
                <div className="gasto-grande" key={e.id}>
                  <span>
                    {CATEGORIAS[e.category]?.[0]} {e.description} <small className="quando">{diaMes(e.date)}</small>
                  </span>
                  <b>{brl(e.amountCents)}</b>
                </div>
              ))}
            </Grupo>
          )}
          <Grupo titulo="ℹ️ Mais detalhes" id="resumo-detalhes">
            {me.partner && (
              <>
                <h3 className="grupo-titulo">Saídas: de quem são</h3>
                <div className="detalhe-linha">
                  <span>🔒 Só meu</span>
                  <b>{brl(d.balance.byScope.meuCents)}</b>
                </div>
                <div className="detalhe-linha">
                  <span>💜 Do casal</span>
                  <b>{brl(d.balance.byScope.casalCents)}</b>
                </div>
                <h3 className="grupo-titulo">Entradas de cada um</h3>
                {[me.user, me.partner].map((p) => (
                  <div className="detalhe-linha" key={p.id}>
                    <span style={{ color: corNome(p.color) }}>{p.displayName}</span>
                    <b>{brl(d.incomeByPerson[p.id] ?? 0)}</b>
                  </div>
                ))}
              </>
            )}
            <h3 className="grupo-titulo">Como a conta é feita</h3>
            <p style={{ margin: 0, fontSize: 15 }}>
              Compra no crédito entra pela conta do cartão, em Contas, então nunca soma duas vezes.
              {d.balance.assinaturas.creditCents > 0 && ` As assinaturas no cartão (${brl(d.balance.assinaturas.creditCents)}) também já estão nela.`} A próxima fatura cresce conforme vocês lançam gastos no cartão.
            </p>
            <Link to="/conferir" className="botao-link">
              🤖 conferir cálculos
            </Link>
          </Grupo>
        </>
      )}
    </>
  );
}
