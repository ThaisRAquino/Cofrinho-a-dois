import { useQuery } from '@tanstack/react-query';
import { get } from '../api';
import { Loading } from '../components/Layout';
import { CompararExtrato } from '../components/CompararExtrato';
import { brl, Cabecalho, Grupo, nomeMes, SeletorMes, useMes } from '../ui';

interface Check {
  area: string;
  title: string;
  expectedCents: number;
  shownCents: number;
  ok: boolean;
  how: string;
}
interface Result {
  month: string;
  ok: boolean;
  checkedAt: string;
  checks: Check[];
}

/** Conferidor: refaz as contas direto dos lançamentos e compara com o que as telas mostram. */
export function Conferir() {
  const [mes, setMes] = useMes();
  const q = useQuery({ queryKey: ['check', mes], queryFn: () => get<Result>(`/api/check?month=${mes}`) });
  const r = q.data;
  const areas = r ? Array.from(new Set(r.checks.map((c) => c.area))) : [];
  const erros = r ? r.checks.filter((c) => !c.ok) : [];
  return (
    <>
      <Cabecalho titulo="🤖 Conferir cálculos" sub="Refaço as contas direto dos lançamentos e comparo com o que aparece nas telas." />
      <CompararExtrato />
      <SeletorMes mes={mes} onChange={setMes} />
      {!r ? (
        <Loading />
      ) : (
        <>
          <div className={`painel-msg ${r.ok ? 'positivo' : 'alerta-forte'}`} role="status">
            <b>{r.ok ? 'Tudo certo ✓' : `${erros.length === 1 ? '1 conta não bateu' : `${erros.length} contas não bateram`}`}</b>
            <br />
            {r.ok
              ? `${r.checks.length} conferências de ${nomeMes(r.month, false)} batem com as telas.`
              : 'Me avise aqui no chat com um print desta tela para eu corrigir.'}
          </div>
          <button type="button" className="botao secundario" onClick={() => q.refetch()} disabled={q.isFetching}>
            {q.isFetching ? 'Conferindo...' : 'Conferir de novo'}
          </button>
          {areas.map((a) => {
            const lista = r.checks.filter((c) => c.area === a);
            const ruim = lista.some((c) => !c.ok);
            return (
              <Grupo key={a} id={`conferir-${a}`} titulo={`${ruim ? '⚠️' : '✓'} ${a}`} qtd={lista.length} tom={ruim ? 'alerta' : 'ok'} aberto={ruim}>
                <ul className="lista">
                  {lista.map((c) => (
                    <li key={c.title} className="item">
                      <div style={{ flex: 1 }}>
                        <b className={c.ok ? '' : 'vermelho'}>
                          {c.ok ? '✓' : '⚠️'} {c.title}
                        </b>
                        <br />
                        <small className="dica-suave">{c.how}</small>
                        {!c.ok && (
                          <small className="vermelho">
                            <br />
                            Refeito: {brl(c.expectedCents)} · na tela: {brl(c.shownCents)}
                          </small>
                        )}
                      </div>
                      <b>{brl(c.shownCents)}</b>
                    </li>
                  ))}
                </ul>
              </Grupo>
            );
          })}
        </>
      )}
    </>
  );
}
