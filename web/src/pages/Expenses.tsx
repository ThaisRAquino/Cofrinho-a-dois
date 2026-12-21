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
  Grupo,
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
  from: string;
  to: string;
  items: Expense[];
  totals: { totalCents: number; outsideCardCents: number; creditCents: number; byCategory: Record<string, number> };
}
const KEYS = [['shopping'], ['expenses'], ['cards'], ['purchases'], ['bills'], ['dashboard']];

export function AbasDinheiro() {
  return (
    <nav className="abas" aria-label="Gastos e entradas">
      <NavLink to="/gastos" className={({ isActive }) => (isActive ? 'ativo' : '')}>
        🛒 Gastos
      </NavLink>
      <NavLink to="/assinaturas" className={({ isActive }) => (isActive ? 'ativo' : '')}>
        🔁 Assinaturas
      </NavLink>
      <NavLink to="/entradas" className={({ isActive }) => (isActive ? 'ativo' : '')}>
        💰 Entradas
      </NavLink>
    </nav>
  );
}

type Periodo = 'mes' | 'datas';

interface SubCharge {
  subscriptionId: string;
  name: string;
  date: string;
  amountCents: number;
  paymentMethod: string;
  cardName: string | null;
  ownerId: string;
  shared: boolean;
  category: string;
}

export function Expenses() {
  const me = useMe().data!;
  const [mes, setMes] = useMes();
  const [periodo, setPeriodo] = useState<Periodo>('mes');
  const [de, setDe] = useState(`${mes}-01`);
  const [ate, setAte] = useState(hojeSP());
  const [pessoa, setPessoa] = useState<string>('todos');
  const url = periodo === 'datas' && de && ate ? `/api/expenses?from=${de}&to=${ate}` : `/api/expenses?month=${mes}`;
  const q = useQuery({ queryKey: ['expenses', url], queryFn: () => get<ExpensesResponse & { subscriptions: SubCharge[] }>(url) });
  const [novo, setNovo] = useState(false);
  const [aberto, setAberto] = useState<string | null>(null);
  const atual = q.data?.items.find((i) => i.id === aberto) ?? null;

  const pessoas: [string, string][] = [['todos', 'Todos'], [me.user.id, me.user.displayName], ...(me.partner ? [[me.partner.id, me.partner.displayName] as [string, string]] : [])];
  const daPessoa = <T extends { ownerId: string }>(l: T[]) => (pessoa === 'todos' ? l : l.filter((x) => x.ownerId === pessoa));
  const itens = daPessoa(q.data?.items ?? []);
  const subs = daPessoa(q.data?.subscriptions ?? []);
  const soma = (l: { amountCents: number }[]) => l.reduce((t, x) => t + x.amountCents, 0);
  const pixDeb = (m: string) => m === 'pix' || m === 'debito' || m === 'debito_automatico';
  const outros = (m: string) => m === 'dinheiro' || m === 'boleto' || m === 'transferencia';
  const totalPix = soma(itens.filter((i) => pixDeb(i.paymentMethod))) + soma(subs.filter((x) => pixDeb(x.paymentMethod)));
  const totalCred = soma(itens.filter((i) => i.paymentMethod === 'credito')) + soma(subs.filter((x) => x.paymentMethod === 'credito'));
  const totalOutros = soma(itens.filter((i) => outros(i.paymentMethod))) + soma(subs.filter((x) => outros(x.paymentMethod)));
  const total = totalPix + totalCred + totalOutros;

  // Crédito por cartão
  const porCartao = new Map<string, Expense[]>();
  for (const e of itens.filter((i) => i.paymentMethod === 'credito')) {
    const k = e.card?.name ?? 'Cartão';
    porCartao.set(k, [...(porCartao.get(k) ?? []), e]);
  }
  // Com uma lista só, o total dela é o total do topo: não repete.
  const umGrupo = porCartao.size + (itens.some((i) => pixDeb(i.paymentMethod)) ? 1 : 0) + (itens.some((i) => outros(i.paymentMethod)) ? 1 : 0) + (subs.length ? 1 : 0) === 1;
  const cats: Record<string, number> = {};
  for (const e of itens) cats[e.category] = (cats[e.category] ?? 0) + e.amountCents;
  for (const x of subs) cats[x.category] = (cats[x.category] ?? 0) + x.amountCents;
  const catList = Object.entries(cats).sort((x, y) => y[1] - x[1]);

  const lista = (l: Expense[]) => (
    <ul className="itens">
      {l.map((e) => (
        <li key={e.id}>
          <button type="button" className="item" onClick={() => setAberto(e.id)}>
            <span className="ic" aria-hidden>
              {CATEGORIAS[e.category]?.[0] ?? '📦'}
            </span>
            <span className="meio">
              <b>{e.description}</b>
              <small>
                {e.date === hojeSP() ? 'Hoje' : diaMes(e.date)} · {FORMAS[e.paymentMethod]}
                {e.card && e.card.installments > 1 ? ` em ${e.card.installments}x` : ''}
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
  );

  return (
    <>
      <Cabecalho titulo="Gastos" sub="O que vocês gastaram no dia a dia" />
      <AbasDinheiro />
      {me.partner && (
        <div className="campo" style={{ marginBottom: 8 }}>
          <Escolha label="De quem" value={pessoa} onChange={setPessoa} options={pessoas} />
        </div>
      )}
      <div className="campo" style={{ marginBottom: 8 }}>
        <Escolha
          label="Período"
          value={periodo}
          onChange={setPeriodo}
          options={[
            ['mes', '📅 Por mês'],
            ['datas', '🗓️ Escolher datas'],
          ]}
        />
      </div>
      {periodo === 'mes' ? (
        <SeletorMes mes={mes} onChange={setMes} />
      ) : (
        <div className="grade-2">
          <Campo id="gde" label="De">
            <input id="gde" type="date" value={de} onChange={(ev) => setDe(ev.target.value)} />
          </Campo>
          <Campo id="gate" label="Até">
            <input id="gate" type="date" value={ate} onChange={(ev) => setAte(ev.target.value)} />
          </Campo>
        </div>
      )}
      {q.isLoading && <Loading />}
      {q.data && (
        <>
          <section className="cartao balanco" aria-labelledby="t-bal-gastos">
            <h2 id="t-bal-gastos">Balanço {periodo === 'mes' ? `de ${nomeMes(mes, false)}` : `de ${diaMes(q.data.from)} a ${diaMes(q.data.to)}`}</h2>
            <div className="balanco-total">
              <span>Total gasto{pessoa !== 'todos' ? ` por ${pessoas.find(([id]) => id === pessoa)?.[1]}` : ''}</span>
              <b>{brl(total)}</b>
            </div>
          </section>
          {itens.length === 0 && subs.length === 0 && <Vazio icone="🛒">Nenhum gasto nesse período. Toque em "+ Gasto" para lançar.</Vazio>}
          {itens.some((i) => pixDeb(i.paymentMethod)) && (
            <Grupo titulo="⚡ Pix e débito" qtd={itens.filter((i) => pixDeb(i.paymentMethod)).length} total={umGrupo ? undefined : soma(itens.filter((i) => pixDeb(i.paymentMethod)))} aberto={umGrupo}>
              {lista(itens.filter((i) => pixDeb(i.paymentMethod)))}
            </Grupo>
          )}
          {[...porCartao.entries()].map(([nome, l]) => (
            <Grupo key={nome} titulo={`💳 Crédito · ${nome}`} qtd={l.length} total={umGrupo ? undefined : soma(l)} aberto={umGrupo}>
              {lista(l)}
            </Grupo>
          ))}
          {itens.some((i) => outros(i.paymentMethod)) && (
            <Grupo titulo="💵 Dinheiro, boleto e transferência" qtd={itens.filter((i) => outros(i.paymentMethod)).length} total={umGrupo ? undefined : soma(itens.filter((i) => outros(i.paymentMethod)))} aberto={umGrupo}>
              {lista(itens.filter((i) => outros(i.paymentMethod)))}
            </Grupo>
          )}
          {subs.length > 0 && (
            <Grupo titulo="🔁 Assinaturas" qtd={subs.length} total={soma(subs)}>
              <ul className="lista">
                {subs.map((x) => (
                  <li key={`${x.subscriptionId}-${x.date}`}>
                    <NavLink to="/assinaturas" style={{ flex: 1 }}>
                      {x.name}
                      <small className="dica-suave">
                        {' '}
                        · {diaMes(x.date)} · {FORMAS[x.paymentMethod]}
                        {x.cardName ? ` ${x.cardName}` : ''}
                      </small>
                    </NavLink>
                    <b>{brl(x.amountCents)}</b>
                  </li>
                ))}
              </ul>
            </Grupo>
          )}
          {(totalCred > 0 || subs.length > 0) && (
            <Grupo titulo="ℹ️ Por forma de pagamento" id="gastos-formas">
              {(
                [
                  ['Pix e débito', totalPix],
                  ['Crédito', totalCred],
                  ['Dinheiro, boleto e transferência', totalOutros],
                ] as const
              ).map(([t, v]) => (
                <div className="detalhe-linha" key={t}>
                  <span>{t}</span>
                  <b>{brl(v)}</b>
                </div>
              ))}
              <p className="dica-suave">
                {subs.length > 0 && `Inclui ${brl(soma(subs))} de assinaturas. `}
                {totalCred > 0 && 'O crédito entra no mês pela conta do cartão, em Contas, nunca em dobro.'}
              </p>
            </Grupo>
          )}
          {catList.length > 1 && (
            <Grupo titulo="🏷️ Por categoria" qtd={catList.length}>
              <ul className="lista">
                {catList.map(([c, v]) => (
                  <li key={c}>
                    <span aria-hidden>{CATEGORIAS[c]?.[0]}</span>
                    <span style={{ flex: 1 }}>{CATEGORIAS[c]?.[1] ?? c}</span>
                    <b>{brl(v)}</b>
                  </li>
                ))}
              </ul>
            </Grupo>
          )}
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
          <span>{e.card.installments > 1 ? `${e.card.installments}x de ${brl(Math.round(e.amountCents / e.card.installments))}, a partir de ${nomeMesCurto(e.card.firstMonth)}` : nomeMes(e.card.firstMonth)}</span>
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

/** Lançamento que vem da lista de compras: já preenchido, e ligado à compra para nunca lançar duas vezes. */
export interface GastoDaCompra {
  tripId: string;
  description: string;
  date: string;
  shared: boolean;
}

export function FormGasto({ e, compra, onClose }: { e: Expense | null; compra?: GastoDaCompra; onClose: () => void }) {
  const me = useMe().data!;
  const cards = useCards();
  const ativos = cards.data?.cards.filter((c) => !c.archived && c.kind !== 'carne' && c.kind !== 'boleto') ?? [];
  const { busy, erro, setErro, run } = useAcao();
  const [valor, setValor] = useState<number | null>(e?.amountCents ?? null);
  const [desc, setDesc] = useState(e?.description ?? compra?.description ?? '');
  const [categoria, setCategoria] = useState(e?.category ?? 'mercado');
  const [forma, setForma] = useState(e?.paymentMethod ?? 'pix');
  const [cardId, setCardId] = useState(e?.card?.id ?? '');
  const [parcelas, setParcelas] = useState('1');
  const [data, setData] = useState(e?.date ?? compra?.date ?? hojeSP());
  const [shared, setShared] = useState(e?.shared ?? compra?.shared ?? false);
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
      tripId: compra?.tripId,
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
                <span className="dica-suave" style={{ alignSelf: 'center' }}>
                  📎 {foto.name.slice(0, 30)}
                </span>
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
