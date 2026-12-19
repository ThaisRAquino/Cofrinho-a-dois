import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { del, get, patch, post } from '../api';
import { useMe } from '../hooks';
import { Loading } from '../components/Layout';
import {
  Barra,
  brl,
  Cabecalho,
  Campo,
  CATEGORIAS,
  diaMes,
  diasAte,
  Dono,
  Erro,
  Escolha,
  Folha,
  hojeSP,
  mesAtual,
  MoneyInput,
  nomeMes,
  nomeMesCurto,
  QuemVe,
  SelectCategoria,
  SeletorMes,
  useAcao,
  useMes,
  Vazio,
} from '../ui';

export interface Card {
  id: string;
  name: string;
  kind: 'cartao' | 'carne' | 'terceiro';
  closingDay: number;
  dueDay: number;
  limitCents: number | null;
  ownerId: string;
  shared: boolean;
  remindDaysBefore: number;
  archived: boolean;
  version: number;
  usedCents: number;
  linkedBill: string | null;
}
interface Invoice {
  cardId: string;
  cardName: string;
  kind: Card['kind'];
  ownerId: string;
  shared: boolean;
  month: string;
  dueDate: string;
  totalCents: number;
  paidAt: string | null;
  paidAmountCents: number | null;
  linkedBill: string | null;
  items: { purchaseId: string; description: string; category: string; number: number; of: number; amountCents: number }[];
}
interface Purchase {
  id: string;
  cardId: string;
  description: string;
  category: string;
  totalCents: number;
  installments: number;
  firstMonth: string;
  lastMonth: string;
  currentNumber: number | null;
  currentAmountCents: number | null;
  currentPaid: boolean;
  paidInstallments: number;
  monthsLeft: number;
  remainingCents: number;
  finished: boolean;
  version: number;
}
const KEYS = [['cards'], ['purchases'], ['expenses']];
export const ICONE_TIPO: Record<string, string> = { cartao: '💳', carne: '🧾', terceiro: '🤝' };
const TIPOS: [Card['kind'], string][] = [
  ['cartao', '💳 Cartão nosso'],
  ['carne', '🧾 Carnê ou boleto'],
  ['terceiro', '🤝 Cartão de outra pessoa'],
];

export function useCards(mes = mesAtual()) {
  return useQuery({ queryKey: ['cards', mes], queryFn: () => get<{ month: string; cards: Card[]; invoices: Invoice[]; totalCents: number }>(`/api/cards?month=${mes}`) });
}

type Aba = 'faturas' | 'parcelas' | 'cartoes';

export function Cards() {
  const [sp, setSp] = useSearchParams();
  const aba = (sp.get('aba') as Aba) || 'faturas';
  const setAba = (a: Aba) => {
    const n = new URLSearchParams(sp);
    n.set('aba', a);
    setSp(n, { replace: true });
  };
  const [novaCompra, setNovaCompra] = useState(false);
  return (
    <>
      <Cabecalho
        titulo="Cartões e parcelas"
        sub="Faturas, parcelas e quanto falta"
        acao={
          <button type="button" className="botao pequeno" onClick={() => setNovaCompra(true)}>
            + Parcelado
          </button>
        }
      />
      <div className="abas" role="tablist">
        {(
          [
            ['faturas', 'Faturas'],
            ['parcelas', 'Parcelas'],
            ['cartoes', 'Cartões e carnês'],
          ] as const
        ).map(([k, t]) => (
          <button key={k} type="button" role="tab" aria-selected={aba === k} onClick={() => setAba(k)}>
            {t}
          </button>
        ))}
      </div>
      {aba === 'faturas' && <Faturas />}
      {aba === 'parcelas' && <Parcelas />}
      {aba === 'cartoes' && <Cartoes />}
      {novaCompra && <FormCompra onClose={() => setNovaCompra(false)} />}
    </>
  );
}

function SemCartao() {
  const [novo, setNovo] = useState(false);
  return (
    <Vazio icone="💳">
      Cadastre o cartão (com fechamento e vencimento), o carnê/boleto ou o cartão de outra pessoa onde há parcelas. As compras entram sozinhas no mês certo.
      <br />
      <button type="button" className="botao secundario" style={{ marginTop: 12 }} onClick={() => setNovo(true)}>
        Cadastrar
      </button>
      {novo && <FormCartao c={null} onClose={() => setNovo(false)} />}
    </Vazio>
  );
}

function Faturas() {
  const me = useMe().data!;
  const [mes, setMes] = useMes();
  const q = useCards(mes);
  const { busy, erro, run } = useAcao();
  if (q.isLoading) return <Loading />;
  if (!q.data) return null;
  if (q.data.cards.length === 0) return <SemCartao />;
  return (
    <>
      <SeletorMes mes={mes} onChange={setMes} />
      <div className="resumo" style={{ gridTemplateColumns: '1fr' }}>
        <div>
          <small>Total das faturas de {nomeMes(mes, false)}</small>
          <b>{brl(q.data.totalCents)}</b>
        </div>
      </div>
      <Erro msg={erro} />
      {q.data.invoices.map((inv) => {
        const status = inv.paidAt ? 'paga' : inv.totalCents === 0 ? null : diasAte(inv.dueDate) < 0 ? 'atrasada' : diasAte(inv.dueDate) === 0 ? 'vence_hoje' : 'a_vencer';
        return (
          <section key={inv.cardId} className="cartao">
            <div className="titulo-cartao">
              <h2>
                {ICONE_TIPO[inv.kind]} {inv.kind === 'carne' ? '' : 'Fatura '}
                {inv.cardName}
              </h2>
              <Dono me={me} id={inv.ownerId} shared={inv.shared} />
            </div>
            <div className="detalhe-valor" style={{ margin: 0 }}>
              {brl(inv.totalCents)}
            </div>
            <p className="dica-suave" style={{ marginTop: 2 }}>
              Vence {diaMes(inv.dueDate)}
              {status && (
                <>
                  {' · '}
                  <span className={`st ${status}`}>{status === 'paga' ? `Paga em ${diaMes(inv.paidAt!)}` : status === 'atrasada' ? 'Atrasada' : status === 'vence_hoje' ? 'Vence hoje' : `Faltam ${diasAte(inv.dueDate)} dias`}</span>
                </>
              )}
            </p>
            {inv.linkedBill && <p className="dica-suave">🔗 Paga junto com a conta fixa "{inv.linkedBill}". Marcar uma como paga marca a outra.</p>}
            {inv.items.length === 0 ? (
              <p className="dica-suave">Nada nesta fatura.</p>
            ) : (
              <ul className="lista">
                {inv.items.map((i) => (
                  <li key={i.purchaseId}>
                    <span aria-hidden>{CATEGORIAS[i.category]?.[0]}</span>
                    <span style={{ flex: 1, minWidth: 0 }}>
                      {i.description}
                      {i.of > 1 && <small className="dica-suave"> · {i.number}/{i.of}</small>}
                    </span>
                    <b>{brl(i.amountCents)}</b>
                  </li>
                ))}
              </ul>
            )}
            {inv.totalCents > 0 &&
              (inv.paidAt ? (
                <button type="button" className="botao secundario" disabled={busy} onClick={() => run(() => post(`/api/cards/${inv.cardId}/invoices/${mes}/unpay`), { ok: 'Pagamento desfeito.', keys: KEYS })}>
                  Desfazer pagamento
                </button>
              ) : (
                <button type="button" className="botao" disabled={busy} onClick={() => run(() => post(`/api/cards/${inv.cardId}/invoices/${mes}/pay`, {}), { ok: 'Fatura marcada como paga.', keys: KEYS })}>
                  ✓ Marcar fatura como paga
                </button>
              ))}
          </section>
        );
      })}
    </>
  );
}

function Parcelas() {
  const cards = useCards();
  const q = useQuery({ queryKey: ['purchases'], queryFn: () => get<{ month: string; items: Purchase[]; map: { month: string; totalCents: number; ending: number }[] }>('/api/purchases') });
  const [aberta, setAberta] = useState<Purchase | null>(null);
  if (q.isLoading || cards.isLoading) return <Loading />;
  if (!q.data || !cards.data) return null;
  if (cards.data.cards.length === 0) return <SemCartao />;
  const ativas = q.data.items.filter((p) => !p.finished && p.installments > 1);
  const max = Math.max(1, ...q.data.map.map((m) => m.totalCents));
  const nomeCartao = (id: string) => cards.data!.cards.find((c) => c.id === id)?.name ?? '';
  return (
    <>
      <section className="cartao">
        <h2>Mapa dos próximos 12 meses</h2>
        <p className="dica-suave" style={{ marginTop: 0 }}>
          Quanto das faturas já está comprometido com parcelas e compras lançadas.
        </p>
        <div className="mapa" role="list">
          {q.data.map.map((m, i) => (
            <div key={m.month} className={`col ${i === 0 ? 'atual' : ''}`} role="listitem" aria-label={`${nomeMes(m.month)}: ${brl(m.totalCents)}${m.ending ? `, ${m.ending} parcela(s) terminando` : ''}`}>
              <span>{m.totalCents ? Math.round(m.totalCents / 100).toLocaleString('pt-BR') : '–'}</span>
              <div className="b" style={{ height: `${Math.round((m.totalCents / max) * 90)}px` }} />
              <span>{nomeMesCurto(m.month)}</span>
              {m.ending > 0 && <span title="Parcelas terminando">🏁{m.ending}</span>}
            </div>
          ))}
        </div>
      </section>
      <h2 className="grupo-titulo">Parcelamentos em andamento ({ativas.length})</h2>
      <p className="dica-suave">As parcelas diminuem sozinhas quando a fatura (ou a conta fixa ligada a ela) é marcada como paga.</p>
      {ativas.length === 0 && <Vazio icone="🧩">Nenhuma compra parcelada em andamento.</Vazio>}
      <ul className="itens">
        {ativas.map((p) => {
          const pagas = p.paidInstallments;
          return (
            <li key={p.id}>
              <button type="button" className="item" onClick={() => setAberta(p)}>
                <span className="ic" aria-hidden>
                  {CATEGORIAS[p.category]?.[0] ?? '🧩'}
                </span>
                <span className="meio">
                  <b>{p.description}</b>
                  <small>
                    {nomeCartao(p.cardId)} · {p.currentNumber ? `parcela ${p.currentNumber}/${p.installments}${p.currentPaid ? ' ✓ paga' : ''}` : `começa em ${nomeMesCurto(p.firstMonth)}`}
                  </small>
                  <Barra pct={(pagas / p.installments) * 100} />
                </span>
                <span className="valor">
                  {brl(p.currentAmountCents ?? p.totalCents / p.installments)}
                  <small className={p.monthsLeft <= 1 ? 'verde' : ''}>{p.monthsLeft === 1 ? 'falta 1 parcela' : `faltam ${p.monthsLeft} parcelas`}</small>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {aberta && <DetalheCompra p={aberta} cardName={nomeCartao(aberta.cardId)} onClose={() => setAberta(null)} />}
    </>
  );
}

function DetalheCompra({ p, cardName, onClose }: { p: Purchase; cardName: string; onClose: () => void }) {
  const { busy, erro, run } = useAcao();
  return (
    <Folha titulo={p.description} onClose={onClose}>
      <div className="detalhe-valor">{brl(p.totalCents)}</div>
      <div className="detalhe-linha">
        <span>Cartão</span>
        <span>{cardName}</span>
      </div>
      <div className="detalhe-linha">
        <span>Parcelas</span>
        <span>
          {p.installments}x de {brl(Math.round(p.totalCents / p.installments))}
        </span>
      </div>
      <div className="detalhe-linha">
        <span>Primeira fatura</span>
        <span>{nomeMes(p.firstMonth)}</span>
      </div>
      <div className="detalhe-linha">
        <span>Última fatura</span>
        <span>{nomeMes(p.lastMonth)}</span>
      </div>
      <div className="detalhe-linha">
        <span>Parcelas pagas</span>
        <span>
          {p.paidInstallments} de {p.installments} · faltam {p.monthsLeft}
        </span>
      </div>
      <div className="detalhe-linha">
        <span>Ainda falta pagar</span>
        <b>{brl(p.remainingCents)}</b>
      </div>
      <Erro msg={erro} />
      <button
        type="button"
        className="botao perigo"
        style={{ marginTop: 14 }}
        disabled={busy}
        onClick={async () => {
          if (!confirm(`Excluir a compra "${p.description}"? Ela sai de todas as faturas.`)) return;
          if (await run(() => del(`/api/purchases/${p.id}`), { ok: 'Compra excluída.', keys: KEYS })) onClose();
        }}
      >
        Excluir compra
      </button>
    </Folha>
  );
}

function Cartoes() {
  const me = useMe().data!;
  const q = useCards();
  const [form, setForm] = useState<Card | 'novo' | null>(null);
  const { busy, run } = useAcao();
  if (q.isLoading) return <Loading />;
  if (!q.data) return null;
  return (
    <>
      {q.data.cards.length === 0 && <SemCartao />}
      <ul className="itens">
        {q.data.cards
          .filter((c) => !c.archived)
          .map((c) => (
            <li key={c.id} className="cartao" style={{ marginBottom: 0 }}>
              <div className="titulo-cartao">
                <h2>
                  {ICONE_TIPO[c.kind]} {c.name}
                </h2>
                <Dono me={me} id={c.ownerId} shared={c.shared} />
              </div>
              <p className="dica-suave" style={{ marginTop: 0 }}>
                {c.kind === 'carne' ? `Carnê/boleto · vence dia ${c.dueDay}` : `${c.kind === 'terceiro' ? 'Cartão de outra pessoa · ' : ''}Fecha dia ${c.closingDay} · vence dia ${c.dueDay}`}
              </p>
              {c.linkedBill && <p className="dica-suave">🔗 Ligado à conta fixa "{c.linkedBill}"</p>}
              {c.limitCents ? (
                <>
                  <Barra pct={(c.usedCents / c.limitCents) * 100} cor={c.usedCents > c.limitCents * 0.8 ? 'var(--erro)' : undefined} />
                  <p className="dica-suave">
                    {brl(c.usedCents)} comprometido de {brl(c.limitCents)}
                  </p>
                </>
              ) : (
                <p className="dica-suave">Comprometido em parcelas: {brl(c.usedCents)}</p>
              )}
              <button type="button" className="botao secundario" onClick={() => setForm(c)}>
                Editar cartão
              </button>
            </li>
          ))}
      </ul>
      {q.data.cards.length > 0 && (
        <button type="button" className="botao secundario" onClick={() => setForm('novo')}>
          + Cadastrar cartão, carnê ou cartão de outra pessoa
        </button>
      )}
      {q.data.cards.some((c) => c.archived) && (
        <details className="cartao suave" style={{ marginTop: 14 }}>
          <summary>Cartões arquivados</summary>
          <ul className="lista">
            {q.data.cards
              .filter((c) => c.archived)
              .map((c) => (
                <li key={c.id}>
                  <span style={{ flex: 1 }}>{c.name}</span>
                  <button type="button" className="botao texto" disabled={busy} onClick={() => run(() => post(`/api/cards/${c.id}/restore`), { ok: 'Cartão restaurado.', keys: KEYS })}>
                    Restaurar
                  </button>
                </li>
              ))}
          </ul>
        </details>
      )}
      {form && <FormCartao c={form === 'novo' ? null : form} onClose={() => setForm(null)} />}
    </>
  );
}

export function FormCartao({ c, onClose, tipoInicial }: { c: Card | null; onClose: () => void; tipoInicial?: Card['kind'] }) {
  const me = useMe().data!;
  const { busy, erro, setErro, run } = useAcao();
  const [nome, setNome] = useState(c?.name ?? '');
  const [tipo, setTipo] = useState<Card['kind']>(c?.kind ?? tipoInicial ?? 'cartao');
  const [fecha, setFecha] = useState(String(c?.closingDay ?? ''));
  const [vence, setVence] = useState(String(c?.dueDay ?? ''));
  const [limite, setLimite] = useState<number | null>(c?.limitCents ?? null);
  const [aviso, setAviso] = useState(String(c?.remindDaysBefore ?? 3));
  const [shared, setShared] = useState(c?.shared ?? false);
  const dono = !c || c.ownerId === me.user.id;

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    const v = Number(vence);
    const f = tipo === 'carne' ? v : Number(fecha);
    if (!nome.trim()) return setErro('Dê um nome.');
    if (!f || f < 1 || f > 31 || !v || v < 1 || v > 31) return setErro(tipo === 'carne' ? 'Dia do vencimento de 1 a 31.' : 'Dias de fechamento e vencimento de 1 a 31.');
    const body = { name: nome, kind: tipo, closingDay: f, dueDay: v, limitCents: limite || null, remindDaysBefore: Number(aviso), shared };
    const ok = c
      ? await run(() => patch(`/api/cards/${c.id}`, { ...body, version: c.version }), { ok: 'Atualizado.', keys: KEYS })
      : await run(() => post('/api/cards', body), { ok: 'Cadastrado.', keys: KEYS });
    if (ok) onClose();
  }

  return (
    <Folha titulo={c ? 'Editar' : 'Novo cartão ou carnê'} onClose={onClose}>
      <form onSubmit={salvar} noValidate>
        <div className="campo">
          <span className="rotulo">Tipo</span>
          <Escolha label="Tipo" value={tipo} onChange={setTipo} options={TIPOS} />
        </div>
        <Campo id="cn" label={tipo === 'carne' ? 'Nome (loja ou carnê)' : 'Nome do cartão'}>
          <input
            id="cn"
            type="text"
            maxLength={40}
            value={nome}
            placeholder={tipo === 'carne' ? 'Ex.: Carnê da loja de móveis' : tipo === 'terceiro' ? 'Ex.: Cartão da tia' : 'Ex.: Nubank, Inter'}
            onChange={(e) => setNome(e.target.value)}
          />
        </Campo>
        <div className="grade-2">
          {tipo !== 'carne' && (
            <Campo id="cf" label="Fecha dia" dica="Melhor dia de compra">
              <input id="cf" type="number" inputMode="numeric" min={1} max={31} value={fecha} onChange={(e) => setFecha(e.target.value)} />
            </Campo>
          )}
          <Campo id="cv" label="Vence dia">
            <input id="cv" type="number" inputMode="numeric" min={1} max={31} value={vence} onChange={(e) => setVence(e.target.value)} />
          </Campo>
        </div>
        {tipo === 'cartao' && (
          <Campo id="cl" label="Limite (opcional)">
            <MoneyInput id="cl" value={limite} onChange={setLimite} />
          </Campo>
        )}
        <Campo id="ca" label={tipo === 'carne' ? 'Aviso da parcela no celular' : 'Aviso da fatura no celular'}>
          <select id="ca" value={aviso} onChange={(e) => setAviso(e.target.value)}>
            <option value="0">Só no dia do vencimento</option>
            <option value="1">1 dia antes</option>
            <option value="3">3 dias antes</option>
            <option value="5">5 dias antes</option>
            <option value="7">7 dias antes</option>
          </select>
        </Campo>
        <QuemVe me={me} shared={shared} onChange={setShared} disabled={!dono} />
        <Erro msg={erro} />
        <button type="submit" className="botao" disabled={busy}>
          {busy ? 'Salvando...' : 'Salvar'}
        </button>
        {c && dono && (
          <button
            type="button"
            className="botao perigo"
            style={{ marginTop: 10 }}
            disabled={busy}
            onClick={async () => {
              if (!confirm(`Arquivar "${c.name}"? As compras e faturas continuam no histórico.`)) return;
              if (await run(() => del(`/api/cards/${c.id}`), { ok: 'Cartão arquivado.', keys: KEYS })) onClose();
            }}
          >
            Arquivar
          </button>
        )}
      </form>
    </Folha>
  );
}

function FormCompra({ onClose }: { onClose: () => void }) {
  const cards = useCards();
  const { busy, erro, setErro, run } = useAcao();
  const ativos = cards.data?.cards.filter((c) => !c.archived) ?? [];
  const [cardId, setCardId] = useState('');
  const [desc, setDesc] = useState('');
  const [tipoValor, setTipoValor] = useState<'parcela' | 'total'>('parcela');
  const [valor, setValor] = useState<number | null>(null);
  const [n, setN] = useState('10');
  const [jaComecou, setJaComecou] = useState<'s' | 'n'>('s');
  const [atual, setAtual] = useState('1');
  const [data, setData] = useState(hojeSP());
  const [categoria, setCategoria] = useState('outros');
  const [novo, setNovo] = useState(false);
  const card = cardId || ativos[0]?.id || '';

  if (cards.isLoading) return null;
  if (!ativos.length)
    return (
      <Folha titulo="Compra parcelada" onClose={onClose}>
        <SemCartao />
      </Folha>
    );

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    const parcelas = Number(n);
    if (!desc.trim()) return setErro('Descreva a compra.');
    if (!valor) return setErro('Informe o valor.');
    if (!parcelas || parcelas < 1 || parcelas > 480) return setErro('Número de parcelas de 1 a 480.');
    const body = {
      cardId: card,
      description: desc,
      installments: parcelas,
      category: categoria,
      ...(tipoValor === 'parcela' ? { installmentCents: valor } : { totalCents: valor }),
      ...(jaComecou === 's' ? { currentInstallment: Number(atual) || 1 } : { purchaseDate: data }),
    };
    if (await run(() => post('/api/purchases', body), { ok: 'Compra parcelada lançada.', keys: KEYS })) onClose();
  }

  return (
    <Folha titulo="Compra parcelada" onClose={onClose}>
      <form onSubmit={salvar} noValidate>
        <Campo id="pc" label="Onde é pago">
          <select id="pc" value={card} onChange={(e) => (e.target.value === '+novo' ? setNovo(true) : setCardId(e.target.value))}>
            {ativos.map((c) => (
              <option key={c.id} value={c.id}>
                {ICONE_TIPO[c.kind]} {c.name}
              </option>
            ))}
            <option value="+novo">+ Outro (carnê, boleto ou cartão de outra pessoa)</option>
          </select>
        </Campo>
        <Campo id="pd" label="O que foi comprado">
          <input id="pd" type="text" maxLength={80} value={desc} placeholder="Ex.: Geladeira" onChange={(e) => setDesc(e.target.value)} />
        </Campo>
        <div className="campo">
          <span className="rotulo">Valor informado</span>
          <Escolha
            label="Valor informado"
            value={tipoValor}
            onChange={setTipoValor}
            options={[
              ['parcela', 'Valor da parcela'],
              ['total', 'Valor total'],
            ]}
          />
        </div>
        <div className="grade-2">
          <Campo id="pv" label={tipoValor === 'parcela' ? 'Parcela' : 'Total'}>
            <MoneyInput id="pv" value={valor} onChange={setValor} />
          </Campo>
          <Campo id="pn" label="Nº de parcelas">
            <input id="pn" type="number" inputMode="numeric" min={1} max={480} value={n} onChange={(e) => setN(e.target.value)} />
          </Campo>
        </div>
        <div className="campo">
          <span className="rotulo">Já está pagando?</span>
          <Escolha
            label="Já está pagando?"
            value={jaComecou}
            onChange={setJaComecou}
            options={[
              ['s', 'Sim, já começou'],
              ['n', 'Comprei agora'],
            ]}
          />
        </div>
        {jaComecou === 's' ? (
          <Campo id="pa" label="Qual parcela vem na fatura deste mês?" dica={`Ex.: 4 (de ${n || '10'}). O sistema calcula quantas faltam.`}>
            <input id="pa" type="number" inputMode="numeric" min={1} max={Number(n) || 480} value={atual} onChange={(e) => setAtual(e.target.value)} />
          </Campo>
        ) : (
          <Campo id="pdt" label="Data da compra" dica="Se for depois do fechamento, vai para a fatura seguinte.">
            <input id="pdt" type="date" value={data} onChange={(e) => setData(e.target.value)} />
          </Campo>
        )}
        <Campo id="pcat" label="Categoria">
          <SelectCategoria id="pcat" value={categoria} onChange={setCategoria} />
        </Campo>
        <Erro msg={erro} />
        <button type="submit" className="botao" disabled={busy}>
          {busy ? 'Salvando...' : 'Lançar compra'}
        </button>
      </form>
      {novo && <FormCartao c={null} tipoInicial="carne" onClose={() => setNovo(false)} />}
    </Folha>
  );
}
