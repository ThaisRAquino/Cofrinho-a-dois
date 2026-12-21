import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { del, get, patch, post } from '../api';
import { useMe } from '../hooks';
import { Avatar } from '../components/Avatar';
import { Loading, toast } from '../components/Layout';
import { brl, Campo, diaMes, Erro, Folha, pessoa, useAcao } from '../ui';
import { nome, type Feito } from './Chores';
import { FormGasto } from './Expenses';

interface ItemCompra {
  id: string;
  name: string;
  qty: string | null;
  askedBy: string;
  bought: Feito | null;
  eventId: string | null;
  eventDate: string | null;
  eventTitle: string | null;
}
/** Uma compra concluída. */
export interface Compra {
  id: string;
  date: string;
  eventTitle: string | null;
  private: boolean;
  closedBy: string;
  dismissed: boolean;
  launched: boolean;
  expenseId: string | null;
  amountCents: number | null;
  items: { id: string; name: string; qty: string | null }[];
}

const KEYS = [['shopping'], ['activity']];

export function useCompras(enabled = true) {
  return useQuery({ queryKey: ['shopping'], queryFn: () => get<{ items: ItemCompra[]; trips: Compra[] }>('/api/shopping'), enabled });
}

/* ---------- Aba Compras ---------- */

export function Compras() {
  const q = useCompras();
  const { busy, erro, run } = useAcao();
  const [valor, setValor] = useState<Compra | null>(null);
  if (!q.data) return q.isError ? <Erro msg="Não consegui carregar. Confira sua internet." /> : <Loading />;
  const casa = q.data.items.filter((i) => !i.eventId);
  const faltam = casa.filter((i) => !i.bought).length;
  // Listas de compromissos, uma por dia.
  const listas = [...new Map(q.data.items.filter((i) => i.eventId).map((i) => [`${i.eventId}|${i.eventDate}`, i])).values()].sort((a, b) => a.eventDate!.localeCompare(b.eventDate!));

  async function concluir() {
    const r = await run(() => post<{ trip: Compra }>('/api/shopping/finish', {}), { ok: 'Compra feita! 🎉', keys: KEYS });
    if (r) setValor(r.trip);
  }

  return (
    <>
      <section className="cartao" aria-labelledby="t-compras">
        <div className="titulo-cartao">
          <h2 id="t-compras">🛒 Compras da casa</h2>
          {faltam > 0 && <b>{faltam === 1 ? 'falta 1' : `faltam ${faltam}`}</b>}
        </div>
        <ListaItens />
        <Erro msg={erro} />
        {faltam < casa.length && (
          <button type="button" className="botao" style={{ marginTop: 14 }} disabled={busy} onClick={concluir}>
            Concluir compra
          </button>
        )}
      </section>
      {listas.map((l) => (
        <section key={`${l.eventId}|${l.eventDate}`} className="cartao" aria-label={`Lista de ${l.eventTitle}`}>
          <div className="titulo-cartao">
            <h2>
              {l.eventTitle} <small style={{ fontWeight: 400 }}>{diaMes(l.eventDate!)}</small>
            </h2>
          </div>
          <ListaItens eventId={l.eventId!} day={l.eventDate!} />
        </section>
      ))}
      {q.data.trips.length > 0 && <Feitas compras={q.data.trips} onLancar={setValor} />}
      {valor && <FolhaValor compra={valor} onClose={() => setValor(null)} />}
    </>
  );
}

function Feitas({ compras, onLancar }: { compras: Compra[]; onLancar: (c: Compra) => void }) {
  const me = useMe().data!;
  const { busy, run } = useAcao();
  return (
    <section className="cartao" aria-labelledby="t-feitas">
      <div className="titulo-cartao">
        <h2 id="t-feitas">Compras feitas</h2>
      </div>
      {compras.map((c) => (
        <div key={c.id} className="compra-feita">
          <div className="detalhe-linha" style={{ border: 0, padding: 0 }}>
            <span>
              {c.eventTitle ?? 'Compras da casa'}, {diaMes(c.date)}
            </span>
            {c.launched && <b>{c.amountCents === null ? '✓ em Gastos' : brl(c.amountCents)}</b>}
          </div>
          <small className="quando">
            {[`Por ${nome(me, c.closedBy)}`, c.items.map((i) => i.name).join(', ')].filter(Boolean).join(' · ')}
          </small>
          {!c.launched && !c.dismissed && (
            <div className="linha-botoes">
              <button type="button" className="botao pequeno" disabled={busy} onClick={() => onLancar(c)}>
                Lançar valor
              </button>
              <button type="button" className="botao-link" disabled={busy} onClick={() => run(() => post(`/api/shopping/trips/${c.id}/dismiss`), { keys: KEYS })}>
                Não precisa
              </button>
            </div>
          )}
        </div>
      ))}
    </section>
  );
}

/* ---------- Itens ---------- */

/** Itens da lista da casa ou, com eventId e day, os daquele compromisso. */
export function ListaItens({ eventId = null, day }: { eventId?: string | null; day?: string }) {
  const q = useCompras();
  const { busy, erro, setErro, run } = useAcao();
  const [item, setItem] = useState('');
  const [qtd, setQtd] = useState('');
  const [editar, setEditar] = useState<ItemCompra | null>(null);
  const itens = q.data?.items.filter((i) => i.eventId === eventId && (!eventId || i.eventDate === day)) ?? [];
  const sufixo = eventId ?? 'casa';

  async function adicionar(e: React.FormEvent) {
    e.preventDefault();
    if (!item.trim()) return setErro('Escreva o item.');
    const r = await run(() => post<{ already: boolean }>('/api/shopping', { name: item, qty: qtd || null, eventId, day }), { keys: KEYS });
    if (!r) return;
    if (r.already) toast('Esse item já está na lista.');
    setItem('');
    setQtd('');
    document.getElementById(`item-${sufixo}`)?.focus();
  }

  return (
    <>
      <form className="novo-item" onSubmit={adicionar} noValidate>
        <input id={`item-${sufixo}`} type="text" aria-label="Item" placeholder="O que falta?" maxLength={60} value={item} onChange={(e) => setItem(e.target.value)} />
        <input type="text" aria-label="Quantidade" placeholder="Qtd." maxLength={20} value={qtd} onChange={(e) => setQtd(e.target.value)} />
        <button type="submit" className="botao" aria-label="Adicionar" disabled={busy}>
          +
        </button>
      </form>
      <Erro msg={erro} />
      {q.isLoading && <Loading />}
      {q.data && itens.length === 0 && <p className="nada">Lista vazia. Adicione o que está faltando.</p>}
      <ul className="afazeres">
        {[...itens.filter((i) => !i.bought), ...itens.filter((i) => i.bought)].map((i) => (
          <LinhaItem key={i.id} i={i} onEditar={() => setEditar(i)} />
        ))}
      </ul>
      {editar && <FolhaItem i={editar} onClose={() => setEditar(null)} />}
    </>
  );
}

function LinhaItem({ i, onEditar }: { i: ItemCompra; onEditar: () => void }) {
  const me = useMe().data!;
  const { busy, run } = useAcao();
  const autor = i.bought && pessoa(me, i.bought.by);
  const pediu = pessoa(me, i.askedBy);
  return (
    <li className={`item-compra ${i.bought ? 'feita' : ''}`}>
      <button
        type="button"
        className="tique"
        disabled={busy}
        aria-pressed={!!i.bought}
        aria-label={i.bought ? `${i.name}: comprado` : `Comprei "${i.name}"`}
        style={autor ? { background: autor.color, borderColor: autor.color } : undefined}
        onClick={() => run(() => patch(`/api/shopping/${i.id}`, { bought: !i.bought }), { keys: KEYS })}
      >
        {i.bought ? '✓' : ''}
      </button>
      <button type="button" className="abrir meio" onClick={onEditar}>
        <span className="nome-tarefa">
          {i.name}
          {i.qty && ` · ${i.qty}`}
        </span>
        {me.partner && <small>{i.bought ? `Comprado por ${nome(me, i.bought.by)}` : `${i.askedBy === me.user.id ? 'Você' : pediu?.displayName} pediu`}</small>}
      </button>
      {me.partner && (autor ?? pediu) && <Avatar person={(autor ?? pediu)!} size={34} />}
    </li>
  );
}

function FolhaItem({ i, onClose }: { i: ItemCompra; onClose: () => void }) {
  const { busy, erro, setErro, run } = useAcao();
  const [item, setItem] = useState(i.name);
  const [qtd, setQtd] = useState(i.qty ?? '');
  return (
    <Folha titulo="Editar item" onClose={onClose}>
      <form
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          if (!item.trim()) return setErro('Escreva o item.');
          if (await run(() => patch(`/api/shopping/${i.id}`, { name: item, qty: qtd || null }), { ok: 'Item salvo.', keys: KEYS })) onClose();
        }}
      >
        <Campo id="ei" label="Nome do item">
          <input id="ei" type="text" maxLength={60} value={item} onChange={(e) => setItem(e.target.value)} />
        </Campo>
        <Campo id="eq" label="Quantidade (opcional)">
          <input id="eq" type="text" maxLength={20} value={qtd} placeholder="Ex.: 2 caixas" onChange={(e) => setQtd(e.target.value)} />
        </Campo>
        <Erro msg={erro} />
        <button type="submit" className="botao" disabled={busy}>
          Salvar item
        </button>
      </form>
      <div className="linha-botoes">
        <button
          type="button"
          className="botao perigo"
          disabled={busy}
          onClick={async () => {
            if (await run(() => del(`/api/shopping/${i.id}`), { ok: 'Item tirado da lista.', keys: KEYS })) onClose();
          }}
        >
          Tirar da lista
        </button>
      </div>
    </Folha>
  );
}

/* ---------- Valor da compra ---------- */

interface GastoDoDia {
  id: string;
  description: string;
  amountCents: number;
  category: string;
}

/** Depois de concluir: lançar o valor em Gastos, ou apontar o gasto se ele já estiver lá. */
export function FolhaValor({ compra, onClose }: { compra: Compra; onClose: () => void }) {
  const { busy, erro, run } = useAcao();
  const [lancar, setLancar] = useState(false);
  const q = useQuery({ queryKey: ['expenses', 'dia', compra.date], queryFn: () => get<{ items: GastoDoDia[] }>(`/api/expenses?from=${compra.date}&to=${compra.date}`) });
  const titulo = compra.eventTitle ?? 'Compras da casa';
  // Gasto que já é de outra compra não entra na lista.
  const usados = useCompras().data?.trips.map((t) => t.expenseId) ?? [];
  const doDia = q.data?.items.filter((g) => !usados.includes(g.id)) ?? [];
  if (lancar) return <FormGasto e={null} compra={{ tripId: compra.id, description: titulo, date: compra.date, shared: !compra.private }} onClose={onClose} />;
  return (
    <Folha titulo="Quanto deu a compra?" onClose={onClose}>
      <p style={{ marginTop: 0 }}>Quer lançar o valor em Gastos? Você informa quanto foi e como pagou.</p>
      <button type="button" className="botao" onClick={() => setLancar(true)}>
        Lançar em Gastos
      </button>
      {doDia.length > 0 && (
        <>
          <h3 className="grupo-titulo" style={{ margin: '20px 0 4px' }}>
            Já lançou? Toque no gasto
          </h3>
          <ul className="lista">
            {doDia.map((g) => (
              <li key={g.id}>
                <button
                  type="button"
                  className="botao-link"
                  style={{ textAlign: 'left' }}
                  disabled={busy}
                  onClick={async () => {
                    if (await run(() => post(`/api/shopping/trips/${compra.id}/link`, { expenseId: g.id }), { ok: 'Certo, é este gasto. Nada foi lançado de novo.', keys: KEYS })) onClose();
                  }}
                >
                  {g.description}
                </button>
                <b>{brl(g.amountCents)}</b>
              </li>
            ))}
          </ul>
        </>
      )}
      <Erro msg={erro} />
      <div style={{ textAlign: 'center', marginTop: 14 }}>
        <button type="button" className="botao-link" onClick={onClose}>
          Agora não
        </button>
      </div>
    </Folha>
  );
}

/* ---------- Na tela Hoje ---------- */

/** O que falta comprar, em uma linha; tocar abre a lista. */
export function ResumoCompras() {
  const faltam = useCompras().data?.items.filter((i) => !i.bought && !i.eventId) ?? [];
  if (faltam.length === 0) return null;
  const nomes = faltam.slice(0, 4).map((i) => i.name);
  return (
    <Link to="/agenda?aba=compras" className="cartao resumo-compras">
      <div className="titulo-cartao">
        <h2>🛒 Falta comprar</h2>
        <b>{faltam.length}</b>
      </div>
      {nomes.join(', ')}
      {faltam.length > nomes.length && ` e mais ${faltam.length - nomes.length}`}
    </Link>
  );
}
