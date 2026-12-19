import { useRef, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { del, get, patch, post } from '../api';
import { useMe } from '../hooks';
import { Loading, toast } from '../components/Layout';
import { useCards, FormCartao } from './Cards';
import {
  Anexos,
  brl,
  Cabecalho,
  Campo,
  CATEGORIAS,
  diaMes,
  Dono,
  enviarAnexo,
  Erro,
  Escolha,
  Folha,
  FORMAS,
  hojeSP,
  MoneyInput,
  nomeMes,
  nomeMesCurto,
  QuemVe,
  SelectCategoria,
  SeletorMes,
  useAcao,
  useMes,
  Vazio,
  type Anexo,
} from '../ui';

interface Expense {
  id: string;
  description: string;
  amountCents: number;
  date: string;
  category: string;
  paymentMethod: string;
  ownerId: string;
  shared: boolean;
  notes: string | null;
  byAssistant: boolean;
  version: number;
  card: { id: string; name: string; installments: number; firstMonth: string; purchaseId: string } | null;
  attachments: Anexo[];
}
interface ExpensesResponse {
  month: string;
  items: Expense[];
  totals: { totalCents: number; outsideCardCents: number; creditCents: number; byCategory: Record<string, number> };
}
const KEYS = [['expenses'], ['cards'], ['purchases']];

export function AbasDinheiro() {
  return (
    <nav className="abas" aria-label="Gastos e entradas">
      <NavLink to="/gastos" className={({ isActive }) => (isActive ? 'ativo' : '')}>
        🛒 Gastos
      </NavLink>
      <NavLink to="/entradas" className={({ isActive }) => (isActive ? 'ativo' : '')}>
        💰 Entradas
      </NavLink>
    </nav>
  );
}

export function Expenses() {
  const me = useMe().data!;
  const [mes, setMes] = useMes();
  const q = useQuery({ queryKey: ['expenses', mes], queryFn: () => get<ExpensesResponse>(`/api/expenses?month=${mes}`) });
  const [novo, setNovo] = useState(false);
  const [aberto, setAberto] = useState<string | null>(null);
  const atual = q.data?.items.find((i) => i.id === aberto) ?? null;
  const cats = q.data ? Object.entries(q.data.totals.byCategory).sort((a, b) => b[1] - a[1]) : [];

  // Agrupa por dia
  const dias: [string, Expense[]][] = [];
  for (const e of q.data?.items ?? []) {
    const last = dias[dias.length - 1];
    if (last && last[0] === e.date) last[1].push(e);
    else dias.push([e.date, [e]]);
  }

  return (
    <>
      <Cabecalho titulo="Gastos" sub="Com forma de pagamento e foto da notinha" />
      <AbasDinheiro />
      <SeletorMes mes={mes} onChange={setMes} />
      {q.isLoading && <Loading />}
      {q.data && (
        <>
          <div className="resumo">
            <div>
              <small>Total</small>
              <b>{brl(q.data.totals.totalCents)}</b>
            </div>
            <div>
              <small>Pix, débito...</small>
              <b>{brl(q.data.totals.outsideCardCents)}</b>
            </div>
            <div>
              <small>No crédito</small>
              <b>{brl(q.data.totals.creditCents)}</b>
            </div>
          </div>
          {q.data.totals.creditCents > 0 && <p className="dica-suave">Gastos no crédito entram no total do mês pela fatura do cartão, nunca em dobro.</p>}
          {cats.length > 1 && (
            <details className="cartao suave">
              <summary>Por categoria</summary>
              <ul className="lista">
                {cats.map(([c, v]) => (
                  <li key={c}>
                    <span aria-hidden>{CATEGORIAS[c]?.[0]}</span>
                    <span style={{ flex: 1 }}>{CATEGORIAS[c]?.[1] ?? c}</span>
                    <b>{brl(v)}</b>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {q.data.items.length === 0 && <Vazio icone="🛒">Nenhum gasto em {nomeMes(mes)}. Toque em "+ Gasto" para lançar.</Vazio>}
          {dias.map(([d, lista]) => (
            <section key={d}>
              <h2 className="grupo-titulo">{d === hojeSP() ? 'Hoje' : diaMes(d)}</h2>
              <ul className="itens">
                {lista.map((e) => (
                  <li key={e.id}>
                    <button type="button" className="item" onClick={() => setAberto(e.id)}>
                      <span className="ic" aria-hidden>
                        {CATEGORIAS[e.category]?.[0] ?? '📦'}
                      </span>
                      <span className="meio">
                        <b>{e.description}</b>
                        <small>
                          {FORMAS[e.paymentMethod]}
                          {e.card && ` · ${e.card.name}${e.card.installments > 1 ? ` em ${e.card.installments}x` : ''}`}
                          {e.attachments.length > 0 && ' · 📎'}
                          {e.byAssistant && ' · 🤖'}
                        </small>
                      </span>
                      <span className="valor">
                        {brl(e.amountCents)}
                        <small>
                          <Dono me={me} id={e.ownerId} shared={e.shared} />
                        </small>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
      <button type="button" className="botao fab" onClick={() => setNovo(true)}>
        + Gasto
      </button>
      {novo && <FormGasto e={null} onClose={() => setNovo(false)} />}
      {atual && <DetalheGasto e={atual} onClose={() => setAberto(null)} />}
    </>
  );
}

function DetalheGasto({ e, onClose }: { e: Expense; onClose: () => void }) {
  const me = useMe().data!;
  const [editar, setEditar] = useState(false);
  const { busy, erro, run } = useAcao();
  if (editar) return <FormGasto e={e} onClose={() => setEditar(false)} />;
  return (
    <Folha titulo={e.description} onClose={onClose}>
      <div className="detalhe-valor">{brl(e.amountCents)}</div>
      <div className="detalhe-linha">
        <span>Data</span>
        <span>{diaMes(e.date)}</span>
      </div>
      <div className="detalhe-linha">
        <span>Categoria</span>
        <span>{CATEGORIAS[e.category]?.join(' ')}</span>
      </div>
      <div className="detalhe-linha">
        <span>Pagamento</span>
        <span>
          {FORMAS[e.paymentMethod]}
          {e.card && ` · ${e.card.name}`}
        </span>
      </div>
      {e.card && (
        <div className="detalhe-linha">
          <span>Na fatura</span>
          <span>
            {e.card.installments > 1 ? `${e.card.installments}x de ${brl(Math.round(e.amountCents / e.card.installments))}, a partir de ${nomeMesCurto(e.card.firstMonth)}` : nomeMes(e.card.firstMonth)}
          </span>
        </div>
      )}
      {me.partner && (
        <div className="detalhe-linha">
          <span>Quem vê</span>
          <Dono me={me} id={e.ownerId} shared={e.shared} />
        </div>
      )}
      {e.byAssistant && (
        <div className="detalhe-linha">
          <span>Lançado por</span>
          <span>🤖 Assistente</span>
        </div>
      )}
      {e.notes && <p className="dica-suave">{e.notes}</p>}
      <h3 style={{ marginTop: 16 }}>Notinha</h3>
      <Anexos kind="expense" refId={e.id} items={e.attachments} keys={KEYS} rotulo="foto da notinha" />
      <Erro msg={erro} />
      <div className="linha-botoes">
        <button type="button" className="botao secundario" onClick={() => setEditar(true)}>
          Editar
        </button>
        <button
          type="button"
          className="botao perigo"
          disabled={busy}
          onClick={async () => {
            if (!confirm(`Excluir o gasto "${e.description}"?${e.card ? ' Ele também sai da fatura do cartão.' : ''}`)) return;
            if (await run(() => del(`/api/expenses/${e.id}`), { ok: 'Gasto excluído.', keys: KEYS })) onClose();
          }}
        >
          Excluir
        </button>
      </div>
    </Folha>
  );
}

const FORMAS_RAPIDAS = ['pix', 'debito', 'credito', 'dinheiro', 'boleto', 'transferencia'] as const;

function FormGasto({ e, onClose }: { e: Expense | null; onClose: () => void }) {
  const me = useMe().data!;
  const cards = useCards();
  const ativos = cards.data?.cards.filter((c) => !c.archived && c.kind !== 'carne' && c.kind !== 'boleto') ?? [];
  const { busy, erro, setErro, run } = useAcao();
  const [valor, setValor] = useState<number | null>(e?.amountCents ?? null);
  const [desc, setDesc] = useState(e?.description ?? '');
  const [categoria, setCategoria] = useState(e?.category ?? 'mercado');
  const [forma, setForma] = useState(e?.paymentMethod ?? 'pix');
  const [cardId, setCardId] = useState(e?.card?.id ?? '');
  const [parcelas, setParcelas] = useState('1');
  const [data, setData] = useState(e?.date ?? hojeSP());
  const [shared, setShared] = useState(e?.shared ?? false);
  const [notas, setNotas] = useState(e?.notes ?? '');
  const [foto, setFoto] = useState<File | null>(null);
  const [novoCartao, setNovoCartao] = useState(false);
  const fotoRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const credito = forma === 'credito';
  const card = cardId || ativos[0]?.id || '';
  const travaForma = !!e; // trocar entre crédito e outra forma: excluir e lançar de novo

  async function salvar(ev: React.FormEvent) {
    ev.preventDefault();
    if (!valor) return setErro('Informe o valor.');
    if (!desc.trim()) return setErro('Descreva o gasto.');
    if (credito && !card) return setErro('Cadastre ou escolha o cartão.');
    if (e) {
      const body = { description: desc, amountCents: valor, date: data, category: categoria, notes: notas.trim() || null, ...(credito ? {} : { paymentMethod: forma, shared }) };
      if (await run(() => patch(`/api/expenses/${e.id}`, { ...body, version: e.version }), { ok: 'Gasto atualizado.', keys: KEYS })) onClose();
      return;
    }
    const body = {
      description: desc,
      amountCents: valor,
      date: data,
      category: categoria,
      paymentMethod: forma,
      notes: notas.trim() || null,
      ...(credito ? { cardId: card, installments: Number(parcelas) || 1 } : { shared }),
    };
    let fotoFalhou = false;
    const r = await run(
      async () => {
        const res = await post<{ id: string }>('/api/expenses', body);
        if (foto) {
          try {
            await enviarAnexo('expense', res.id, foto);
          } catch {
            fotoFalhou = true;
          }
        }
        return res;
      },
      { keys: KEYS },
    );
    if (r) {
      toast(fotoFalhou ? 'Gasto salvo, mas a foto não foi enviada. Abra o gasto e anexe de novo.' : 'Gasto lançado.');
      onClose();
    }
  }

  return (
    <Folha titulo={e ? 'Editar gasto' : 'Novo gasto'} onClose={onClose}>
      <form onSubmit={salvar} noValidate>
        {!e && (
          <div className="campo">
            <span className="rotulo">Foto da notinha (opcional)</span>
            <input ref={fotoRef} type="file" accept="image/*,application/pdf" hidden onChange={(ev) => setFoto(ev.target.files?.[0] ?? null)} />
            <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={(ev) => setFoto(ev.target.files?.[0] ?? null)} />
            {foto ? (
              <div className="grade-2">
                <span className="dica-suave" style={{ alignSelf: 'center' }}>📎 {foto.name.slice(0, 30)}</span>
                <button type="button" className="botao secundario" onClick={() => setFoto(null)}>
                  Remover foto
                </button>
              </div>
            ) : (
              <div className="grade-2">
                <button type="button" className="botao secundario" onClick={() => cameraRef.current?.click()}>
                  📷 Tirar foto
                </button>
                <button type="button" className="botao secundario" onClick={() => fotoRef.current?.click()}>
                  📎 Escolher arquivo
                </button>
              </div>
            )}
          </div>
        )}
        <Campo id="gv" label="Valor">
          <MoneyInput id="gv" value={valor} onChange={setValor} autoFocus={!e} />
        </Campo>
        <Campo id="gd" label="O que foi">
          <input id="gd" type="text" maxLength={80} value={desc} placeholder="Ex.: Mercado do mês" onChange={(ev) => setDesc(ev.target.value)} />
        </Campo>
        <Campo id="gc" label="Categoria">
          <SelectCategoria id="gc" value={categoria} onChange={setCategoria} />
        </Campo>
        <div className="campo">
          <span className="rotulo">Forma de pagamento</span>
          {travaForma ? (
            <span>
              {FORMAS[forma]}
              {e?.card && ` · ${e.card.name}`}
            </span>
          ) : (
            <Escolha label="Forma de pagamento" value={forma} onChange={setForma} options={FORMAS_RAPIDAS.map((f) => [f, FORMAS[f]])} />
          )}
        </div>
        {credito && !e && (
          <>
            {ativos.length === 0 ? (
              <div className="alerta info">
                Nenhum cartão cadastrado.{' '}
                <button type="button" className="botao-link" onClick={() => setNovoCartao(true)}>
                  Cadastrar cartão
                </button>
              </div>
            ) : (
              <div className="grade-2">
                <Campo id="gcard" label="Cartão">
                  <select id="gcard" value={card} onChange={(ev) => setCardId(ev.target.value)}>
                    {ativos.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </Campo>
                <Campo id="gp" label="Parcelas">
                  <select id="gp" value={parcelas} onChange={(ev) => setParcelas(ev.target.value)}>
                    {Array.from({ length: 24 }, (_, i) => i + 1).map((n) => (
                      <option key={n} value={n}>
                        {n === 1 ? 'À vista' : `${n}x${valor ? ` de ${brl(Math.round(valor / n))}` : ''}`}
                      </option>
                    ))}
                  </select>
                </Campo>
              </div>
            )}
            <p className="dica-suave">Entra na fatura do cartão e conta no mês da fatura, uma vez só.</p>
          </>
        )}
        <Campo id="gdata" label="Data">
          <input id="gdata" type="date" value={data} onChange={(ev) => setData(ev.target.value)} />
        </Campo>
        {!credito && <QuemVe me={me} shared={shared} onChange={setShared} disabled={!!e && e.ownerId !== me.user.id} />}
        {credito && me.partner && <p className="dica-suave">No crédito, quem vê o gasto é definido pelo cartão.</p>}
        <Campo id="gn" label="Observação (opcional)">
          <textarea id="gn" maxLength={300} value={notas} onChange={(ev) => setNotas(ev.target.value)} />
        </Campo>
        <Erro msg={erro} />
        <button type="submit" className="botao" disabled={busy}>
          {busy ? 'Salvando...' : e ? 'Salvar' : 'Lançar gasto'}
        </button>
      </form>
      {novoCartao && <FormCartao c={null} onClose={() => setNovoCartao(false)} />}
    </Folha>
  );
}
