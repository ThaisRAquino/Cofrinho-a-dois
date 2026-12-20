import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { del, get, patch, post } from '../api';
import { useMe } from '../hooks';
import { Loading } from '../components/Layout';
import { AbasDinheiro } from './Expenses';
import { brl, Cabecalho, Campo, diaMes, Dono, Erro, Escolha, Folha, hojeSP, Interruptor, MoneyInput, nomeMes, pessoa, QuemVe, SeletorMes, useAcao, useMes, Vazio } from '../ui';

interface Income {
  id: string;
  description: string;
  amountCents: number;
  date: string;
  recurring: boolean;
  shared: boolean;
  ownerId: string;
  version: number;
}
const KEYS = [['incomes']];

export function Incomes() {
  const me = useMe().data!;
  const [mes, setMes] = useMes();
  const q = useQuery({ queryKey: ['incomes', mes], queryFn: () => get<{ items: Income[]; totals: { totalCents: number; byPerson: Record<string, number>; hiddenCents: number } }>(`/api/incomes?month=${mes}`) });
  const [form, setForm] = useState<Income | 'nova' | null>(null);
  return (
    <>
      <Cabecalho titulo="Entradas" sub="Salários e outros valores que entram" />
      <AbasDinheiro />
      <SeletorMes mes={mes} onChange={setMes} />
      {q.isLoading && <Loading />}
      {q.data && (
        <>
          <div className="resumo" style={{ gridTemplateColumns: me.partner ? '1fr 1fr 1fr' : '1fr' }}>
            <div className="ok">
              <small>Total do mês</small>
              <b>{brl(q.data.totals.totalCents)}</b>
            </div>
            {me.partner &&
              [me.user, me.partner].map((p) => (
                <div key={p.id}>
                  <small style={{ color: p.color }}>{p.displayName}</small>
                  <b>{brl(q.data!.totals.byPerson[p.id] ?? 0)}</b>
                </div>
              ))}
          </div>
          {me.partner && (
            <p className="dica-suave">
              Os totais somam as entradas dos dois. As marcadas como "só eu" entram só no total: a lista mostra apenas para quem lançou
              {q.data.totals.hiddenCents > 0 && ` (${brl(q.data.totals.hiddenCents)} de ${me.partner.displayName} estão nessa situação)`}.
            </p>
          )}
          {q.data.items.length === 0 && <Vazio icone="💰">Nenhuma entrada em {nomeMes(mes)}. Lance o salário e marque "repete todo mês" para ele aparecer sozinho nos próximos meses.</Vazio>}
          <ul className="itens">
            {q.data.items.map((i) => {
              const p = pessoa(me, i.ownerId);
              return (
                <li key={i.id}>
                  <button type="button" className="item" onClick={() => setForm(i)}>
                    <span className="ic" aria-hidden>
                      💰
                    </span>
                    <span className="meio">
                      <b>{i.description}</b>
                      <small>
                        {diaMes(i.date)}
                        {i.recurring && ' · repete todo mês'}
                        {me.partner && p && ` · ${p.displayName}`}
                      </small>
                    </span>
                    <span className="valor verde">
                      {brl(i.amountCents)}
                      <small>
                        <Dono me={me} id={i.ownerId} shared={i.shared} />
                      </small>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
      <button type="button" className="botao fab" onClick={() => setForm('nova')}>
        + Entrada
      </button>
      {form && <FormEntrada i={form === 'nova' ? null : form} mes={mes} onClose={() => setForm(null)} />}
    </>
  );
}

function FormEntrada({ i, mes, onClose }: { i: Income | null; mes: string; onClose: () => void }) {
  const me = useMe().data!;
  const { busy, erro, setErro, run } = useAcao();
  const [desc, setDesc] = useState(i?.description ?? 'Salário');
  const [valor, setValor] = useState<number | null>(i?.amountCents ?? null);
  const [data, setData] = useState(i?.date ?? (mes === hojeSP().slice(0, 7) ? hojeSP() : `${mes}-05`));
  const [repete, setRepete] = useState(i?.recurring ?? true);
  const [shared, setShared] = useState(i?.shared ?? true);
  const dono = !i || i.ownerId === me.user.id;
  const [deQuem, setDeQuem] = useState(i?.ownerId ?? me.user.id);
  const doOutro = deQuem !== me.user.id;

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (!desc.trim()) return setErro('Descreva a entrada.');
    if (!valor) return setErro('Informe o valor.');
    const body = { description: desc, amountCents: valor, date: data, recurring: repete, shared: doOutro ? true : shared, ...(dono && { ownerId: deQuem }) };
    const ok = i
      ? await run(() => patch(`/api/incomes/${i.id}`, { ...body, version: i.version }), { ok: 'Entrada atualizada.', keys: KEYS })
      : await run(() => post('/api/incomes', body), { ok: 'Entrada lançada.', keys: KEYS });
    if (ok) onClose();
  }

  return (
    <Folha titulo={i ? 'Editar entrada' : 'Nova entrada'} onClose={onClose}>
      <form onSubmit={salvar} noValidate>
        <Campo id="ed" label="Descrição">
          <input id="ed" type="text" maxLength={60} value={desc} onChange={(e) => setDesc(e.target.value)} />
        </Campo>
        <div className="grade-2">
          <Campo id="ev" label="Valor">
            <MoneyInput id="ev" value={valor} onChange={setValor} autoFocus={!i} />
          </Campo>
          <Campo id="edt" label="Data">
            <input id="edt" type="date" value={data} onChange={(e) => setData(e.target.value)} />
          </Campo>
        </div>
        <Interruptor checked={repete} onChange={setRepete}>
          Repete todo mês (ex.: salário)
        </Interruptor>
        {i && <p className="dica-suave">A alteração vale só para {nomeMes(mes)}. {i.recurring && 'Desligar a repetição remove os próximos meses.'}</p>}
        {me.partner && dono && (
          <Campo id="eq" label="De quem é esta entrada?" dica={doOutro ? `Conta no total de ${me.partner.displayName} e fica visível para os dois.` : undefined}>
            <Escolha
              label="De quem é esta entrada"
              value={deQuem}
              onChange={setDeQuem}
              options={[
                [me.user.id, `${me.user.displayName} (eu)`],
                [me.partner.id, me.partner.displayName],
              ]}
            />
          </Campo>
        )}
        {!doOutro && <QuemVe me={me} shared={shared} onChange={setShared} disabled={!dono} />}
        <Erro msg={erro} />
        <button type="submit" className="botao" disabled={busy}>
          {busy ? 'Salvando...' : i ? 'Salvar' : 'Lançar entrada'}
        </button>
        {i && (
          <button
            type="button"
            className="botao perigo"
            style={{ marginTop: 10 }}
            disabled={busy}
            onClick={async () => {
              if (!confirm(`Excluir "${i.description}" de ${nomeMes(mes)}?${i.recurring ? ' A repetição para a partir deste mês.' : ''}`)) return;
              if (await run(() => del(`/api/incomes/${i.id}`), { ok: 'Entrada excluída.', keys: KEYS })) onClose();
            }}
          >
            Excluir
          </button>
        )}
      </form>
    </Folha>
  );
}
