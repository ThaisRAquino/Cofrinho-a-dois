import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { get, patch, post, put } from '../api';
import { useMe } from '../hooks';
import { Loading } from '../components/Layout';
import { AbasDinheiro } from './Expenses';
import { useCards } from './Cards';
import { brl, Cabecalho, Campo, CATEGORIAS, diaMes, Dono, Erro, Folha, FORMAS, Grupo, mesAtual, MoneyInput, nomeMes, QuemVe, SelectCategoria, SeletorMes, useAcao, useMes, Vazio } from '../ui';

interface Sub {
  id: string;
  name: string;
  amountCents: number;
  chargeDay: number;
  paymentMethod: string;
  cardId: string | null;
  cardName: string | null;
  category: string;
  ownerId: string;
  shared: boolean;
  status: 'ativa' | 'pausada' | 'cancelada';
  startMonth: string;
  endMonth: string | null;
  remindDaysBefore: number;
  month: { month: string; amountCents: number; date: string; adjusted: boolean } | null;
  nextChargeDate: string | null;
  version: number;
}
interface SubsResponse {
  month: string;
  items: Sub[];
  totals: { totalCents: number; creditCents: number; byPerson: Record<string, number>; byCard: Record<string, { cardName: string; totalCents: number }>; active: number };
}
const KEYS = [['subscriptions'], ['expenses'], ['dashboard'], ['purchases'], ['bills']];

export function Subscriptions() {
  const me = useMe().data!;
  const [mes, setMes] = useMes();
  const q = useQuery({ queryKey: ['subscriptions', mes], queryFn: () => get<SubsResponse>(`/api/subscriptions?month=${mes}`) });
  const [form, setForm] = useState<Sub | 'nova' | null>(null);
  const [sp, setSp] = useSearchParams();
  const [aberta, setAberta] = useState<string | null>(null);
  // Veio da agenda: abre a assinatura tocada.
  useEffect(() => {
    const s = sp.get('assinatura');
    if (!s) return;
    setAberta(s);
    const n = new URLSearchParams(sp);
    n.delete('assinatura');
    setSp(n, { replace: true });
  }, [sp, setSp]);
  const atual = q.data?.items.find((i) => i.id === aberta) ?? null;
  const ativas = q.data?.items.filter((i) => i.status === 'ativa') ?? [];
  const pausadas = q.data?.items.filter((i) => i.status === 'pausada') ?? [];
  const canceladas = q.data?.items.filter((i) => i.status === 'cancelada') ?? [];

  const lista = (l: Sub[]) => (
    <ul className="itens">
      {l.map((x) => (
        <li key={x.id}>
          <button type="button" className="item" onClick={() => setAberta(x.id)}>
            <span className="ic" aria-hidden>
              {CATEGORIAS[x.category]?.[0] ?? '🔁'}
            </span>
            <span className="meio">
              <b>{x.name}</b>
              <small>
                Todo dia {x.chargeDay} · {FORMAS[x.paymentMethod]}
                {x.cardName ? ` ${x.cardName}` : ''}
                {x.status === 'ativa' && x.nextChargeDate ? ` · próxima ${diaMes(x.nextChargeDate)}` : ''}
              </small>
            </span>
            <span className="valor">
              {brl(x.month?.amountCents ?? x.amountCents)}
              <small>
                <Dono me={me} id={x.ownerId} shared={x.shared} />
              </small>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );

  return (
    <>
      <Cabecalho
        titulo="Assinaturas"
        sub="Repetem todo mês até pausar ou cancelar"
        acao={
          <button type="button" className="botao pequeno" onClick={() => setForm('nova')}>
            + Assinatura
          </button>
        }
      />
      <AbasDinheiro />
      <SeletorMes mes={mes} onChange={setMes} />
      {q.isLoading && <Loading />}
      {q.data && (
        <>
          <section className="cartao balanco">
            <h2>Assinaturas de {nomeMes(mes, false)}</h2>
            <div className="balanco-total">
              <span>
                Cobranças do mês ({q.data.totals.active} ativa{q.data.totals.active === 1 ? '' : 's'}) · só aviso
              </span>
              <b>{brl(q.data.totals.totalCents)}</b>
            </div>
            <div className="balanco-linhas">
              {[me.user, ...(me.partner ? [me.partner] : [])].map((p) =>
                q.data!.totals.byPerson[p.id] ? (
                  <div key={p.id} className="balanco-linha">
                    <b>{p.displayName}</b>
                    <span>{brl(q.data!.totals.byPerson[p.id])}</span>
                  </div>
                ) : null,
              )}
              {Object.entries(q.data.totals.byCard).map(([id, c]) => (
                <div key={id} className="balanco-linha">
                  <b>💳 {c.cardName}</b>
                  <span>{brl(c.totalCents)} cobrado no cartão</span>
                </div>
              ))}
            </div>
            <p className="dica-suave" style={{ marginBottom: 0 }}>
              Assinatura é só aviso: a cobrança já passa no cartão de crédito e entra pela fatura. Por isso ela não soma no total do cartão, nas saídas, no saldo nem no que falta pagar.
            </p>
          </section>
          {q.data.items.length === 0 && <Vazio icone="🔁">Cadastre Netflix, Spotify e outras cobranças mensais. Elas passam sozinhas para o mês seguinte.</Vazio>}
          {ativas.length > 0 && (
            <Grupo titulo="Ativas" qtd={ativas.length} total={ativas.reduce((t, x) => t + (x.month?.amountCents ?? 0), 0)} aberto>
              {lista(ativas)}
            </Grupo>
          )}
          {pausadas.length > 0 && (
            <Grupo titulo="Pausadas" qtd={pausadas.length}>
              {lista(pausadas)}
            </Grupo>
          )}
          {canceladas.length > 0 && (
            <Grupo titulo="Canceladas" qtd={canceladas.length}>
              {lista(canceladas)}
            </Grupo>
          )}
        </>
      )}
      {atual && !form && <Detalhe s={atual} mes={mes} onClose={() => setAberta(null)} onEdit={() => setForm(atual)} />}
      {form && <FormAssinatura s={form === 'nova' ? null : form} onClose={() => setForm(null)} />}
    </>
  );
}

function Detalhe({ s, mes, onClose, onEdit }: { s: Sub; mes: string; onClose: () => void; onEdit: () => void }) {
  const { busy, erro, run } = useAcao();
  const [valorMes, setValorMes] = useState<number | null>(s.month?.amountCents ?? s.amountCents);
  const acao = async (a: 'pause' | 'resume' | 'cancel', ok: string) => {
    if (a === 'cancel' && !confirm(`Cancelar "${s.name}"? Ela sai dos próximos meses e continua no histórico.`)) return;
    if (await run(() => post(`/api/subscriptions/${s.id}/${a}`, {}), { ok, keys: KEYS })) onClose();
  };
  return (
    <Folha titulo={s.name} onClose={onClose}>
      <div className="detalhe-valor">{brl(s.amountCents)} por mês</div>
      <div className="detalhe-linha">
        <span>Cobrança</span>
        <span>
          todo dia {s.chargeDay} · {FORMAS[s.paymentMethod]}
          {s.cardName ? ` ${s.cardName}` : ''}
        </span>
      </div>
      <div className="detalhe-linha">
        <span>Situação</span>
        <span>
          {s.status === 'ativa' ? `Ativa${s.nextChargeDate ? ` · próxima ${diaMes(s.nextChargeDate)}` : ''}` : s.status === 'pausada' ? 'Pausada' : `Cancelada${s.endMonth ? ` · última em ${nomeMes(s.endMonth)}` : ''}`}
        </span>
      </div>
      {s.month && (
        <div className="cartao suave" style={{ marginTop: 12 }}>
          <b>Valor de {nomeMes(mes, false)}</b>
          <p className="dica-suave" style={{ margin: '4px 0 8px' }}>
            Se a cobrança veio diferente, ajuste só este mês. Os próximos continuam com {brl(s.amountCents)}.
          </p>
          <Campo id="sv" label="Valor cobrado">
            <MoneyInput id="sv" value={valorMes} onChange={setValorMes} />
          </Campo>
          <button
            type="button"
            className="botao secundario"
            disabled={busy || !valorMes}
            onClick={() => run(() => put(`/api/subscriptions/${s.id}/months/${mes}`, { amountCents: valorMes }), { ok: 'Valor do mês ajustado.', keys: KEYS })}
          >
            Salvar valor deste mês
          </button>
        </div>
      )}
      <Erro msg={erro} />
      <div className="pilha" style={{ marginTop: 14 }}>
        {s.status !== 'cancelada' && (
          <button type="button" className="botao" onClick={onEdit}>
            ✏️ Editar
          </button>
        )}
        {s.status === 'ativa' && (
          <button type="button" className="botao secundario" disabled={busy} onClick={() => acao('pause', 'Assinatura pausada.')}>
            ⏸️ Pausar
          </button>
        )}
        {s.status === 'pausada' && (
          <button type="button" className="botao secundario" disabled={busy} onClick={() => acao('resume', 'Assinatura ativa de novo.')}>
            ▶️ Voltar a cobrar
          </button>
        )}
        {s.status !== 'cancelada' && (
          <button type="button" className="botao perigo" disabled={busy} onClick={() => acao('cancel', 'Assinatura cancelada.')}>
            Cancelar assinatura
          </button>
        )}
      </div>
    </Folha>
  );
}

export function FormAssinatura({ s, onClose, inicial }: { s: Sub | null; onClose: () => void; inicial?: { name: string; amountCents: number; chargeDay: number; category: string; shared: boolean } }) {
  const me = useMe().data!;
  const cards = useCards();
  const cartoes = cards.data?.cards.filter((c) => !c.archived && (c.kind === 'cartao' || c.kind === 'terceiro')) ?? [];
  const { busy, erro, setErro, run } = useAcao();
  const [nome, setNome] = useState(s?.name ?? inicial?.name ?? '');
  const [valor, setValor] = useState<number | null>(s?.amountCents ?? inicial?.amountCents ?? null);
  const [dia, setDia] = useState(String(s?.chargeDay ?? inicial?.chargeDay ?? ''));
  const [forma, setForma] = useState(s?.paymentMethod ?? 'credito');
  const [cardId, setCardId] = useState(s?.cardId ?? '');
  const [categoria, setCategoria] = useState(s?.category ?? inicial?.category ?? 'assinaturas');
  const [shared, setShared] = useState(s?.shared ?? inicial?.shared ?? false);
  const dono = !s || s.ownerId === me.user.id;
  const card = cardId || cartoes[0]?.id || '';

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    const d = Number(dia);
    if (!nome.trim()) return setErro('Dê um nome (ex.: Netflix).');
    if (!valor) return setErro('Informe o valor.');
    if (!d || d < 1 || d > 31) return setErro('Dia da cobrança de 1 a 31.');
    if (forma === 'credito' && !card) return setErro('Cadastre o cartão em Parcelas > Cartões antes.');
    const body = { name: nome, amountCents: valor, chargeDay: d, paymentMethod: forma, cardId: forma === 'credito' ? card : null, category: categoria, shared };
    const ok = s
      ? await run(() => patch(`/api/subscriptions/${s.id}`, { ...body, version: s.version }), { ok: 'Assinatura atualizada.', keys: KEYS })
      : await run(() => post('/api/subscriptions', { ...body, startMonth: mesAtual() }), { ok: 'Assinatura cadastrada.', keys: KEYS });
    if (ok) onClose();
  }

  return (
    <Folha titulo={s ? 'Editar assinatura' : 'Nova assinatura'} onClose={onClose}>
      <form onSubmit={salvar} noValidate>
        <Campo id="sn" label="Nome">
          <input id="sn" type="text" maxLength={60} value={nome} placeholder="Ex.: Netflix, Spotify" onChange={(e) => setNome(e.target.value)} />
        </Campo>
        <div className="grade-2">
          <Campo id="sval" label="Valor previsto">
            <MoneyInput id="sval" value={valor} onChange={setValor} />
          </Campo>
          <Campo id="sdia" label="Dia da cobrança">
            <input id="sdia" type="number" inputMode="numeric" min={1} max={31} value={dia} onChange={(e) => setDia(e.target.value)} />
          </Campo>
        </div>
        <Campo id="sforma" label="Forma de pagamento">
          <select id="sforma" value={forma} onChange={(e) => setForma(e.target.value)}>
            {Object.entries(FORMAS).map(([k, t]) => (
              <option key={k} value={k}>
                {t}
              </option>
            ))}
          </select>
        </Campo>
        {forma === 'credito' && (
          <Campo id="scard" label="Cartão" dica={cartoes.length ? 'Entra na fatura deste cartão todo mês.' : 'Cadastre o cartão em Parcelas > Cartões.'}>
            <select id="scard" value={card} onChange={(e) => setCardId(e.target.value)}>
              {cartoes.map((c) => (
                <option key={c.id} value={c.id}>
                  💳 {c.name}
                </option>
              ))}
            </select>
          </Campo>
        )}
        <Campo id="scat" label="Categoria">
          <SelectCategoria id="scat" value={categoria} onChange={setCategoria} />
        </Campo>
        <QuemVe me={me} shared={shared} onChange={setShared} disabled={!dono} />
        <Erro msg={erro} />
        <button type="submit" className="botao" disabled={busy}>
          {busy ? 'Salvando...' : s ? 'Salvar' : 'Cadastrar assinatura'}
        </button>
      </form>
    </Folha>
  );
}
