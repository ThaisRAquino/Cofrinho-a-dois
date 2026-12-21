import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { del, get, patch, post } from '../api';
import { useMe } from '../hooks';
import { Loading, toast } from '../components/Layout';
import { Previsao, type ForecastMonth } from '../components/Balanco';
import { Barra, brl, Cabecalho, Campo, CATEGORIAS, Erro, Escolha, Folha, Grupo, mesAtual, MoneyInput, nomeMes, nomeMesCurto, QuemVe, SelectCategoria, useAcao, Vazio } from '../ui';

export interface Card {
  id: string;
  name: string;
  kind: 'cartao' | 'carne' | 'boleto' | 'terceiro';
  closingDay: number;
  dueDay: number;
  limitCents: number | null;
  ownerId: string;
  shared: boolean;
  remindDaysBefore: number;
  notifyClosing: boolean;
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
  items: {
    purchaseId: string;
    description: string;
    category: string;
    number: number;
    of: number;
    amountCents: number;
  }[];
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
  prepaid: number;
  version: number;
}
const KEYS = [['cards'], ['purchases'], ['expenses'], ['bills'], ['dashboard']];
export const ICONE_TIPO: Record<string, string> = {
  cartao: '💳',
  carne: '🧾',
  boleto: '📄',
  terceiro: '🤝',
};
export const NOME_TIPO: Record<string, string> = {
  cartao: 'Cartão de crédito',
  carne: 'Carnê',
  boleto: 'Boleto parcelado',
  terceiro: 'Cartão de outra pessoa',
};
/** Carnê e boleto não têm fechamento de fatura. */
export const semFatura = (k: string) => k === 'carne' || k === 'boleto';
const TIPOS: [Card['kind'], string][] = [
  ['cartao', '💳 Cartão nosso'],
  ['carne', '🧾 Carnê'],
  ['boleto', '📄 Boleto parcelado'],
  ['terceiro', '🤝 Cartão de outra pessoa'],
];

export function useCards(mes = mesAtual()) {
  return useQuery({
    queryKey: ['cards', mes],
    queryFn: () =>
      get<{
        month: string;
        cards: Card[];
        invoices: Invoice[];
        totalCents: number;
      }>(`/api/cards?month=${mes}`),
  });
}

const KEYS_ALL = [['cards'], ['purchases'], ['expenses'], ['bills'], ['dashboard']];

function proximoMes(m: string) {
  const [y, mm] = m.split('-').map(Number);
  return mm === 12 ? `${y + 1}-01` : `${y}-${String(mm + 1).padStart(2, '0')}`;
}

export function Cards() {
  const [novo, setNovo] = useState(false);
  const [novoCartao, setNovoCartao] = useState(false);
  const [aba, setAba] = useState<'parcelas' | 'cartoes'>('parcelas');
  return (
    <>
      <Cabecalho
        titulo="Parcelas"
        sub="Em qual parcela vocês estão e quando acaba"
        acao={
          aba === 'parcelas' ? (
            <button type="button" className="botao pequeno" onClick={() => setNovo(true)}>
              + Parcelado
            </button>
          ) : (
            <button type="button" className="botao pequeno" onClick={() => setNovoCartao(true)}>
              + Cartão
            </button>
          )
        }
      />
      <div className="abas" role="tablist">
        {(
          [
            ['parcelas', 'Parcelas'],
            ['cartoes', 'Cartões (fechamento)'],
          ] as const
        ).map(([k, t]) => (
          <button key={k} type="button" role="tab" aria-selected={aba === k} onClick={() => setAba(k)}>
            {t}
          </button>
        ))}
      </div>
      {aba === 'parcelas' ? <Parcelas onNovo={() => setNovo(true)} /> : <Cartoes onNovo={() => setNovoCartao(true)} />}
      {novo && <FormParcelado onClose={() => setNovo(false)} />}
      {novoCartao && <FormCartao c={null} soCartao onClose={() => setNovoCartao(false)} />}
    </>
  );
}

/** Cartões só para o fechamento: avisa no celular antes de fechar para atualizar a conta do cartão em Contas. */
function Cartoes({ onNovo }: { onNovo: () => void }) {
  const q = useCards();
  const [editar, setEditar] = useState<Card | null>(null);
  if (q.isLoading) return <Loading />;
  if (!q.data) return null;
  const lista = q.data.cards.filter((c) => !c.archived && !semFatura(c.kind));
  return (
    <>
      <p className="dica-suave">
        Aqui é só para o fechamento. Alguns dias antes de fechar chega um aviso no celular para vocês conferirem o valor da fatura e atualizarem a conta do cartão em Contas. O pagamento é feito em Contas.
      </p>
      {lista.length === 0 && (
        <Vazio icone="💳">
          Nenhum cartão cadastrado.
          <br />
          <button type="button" className="botao secundario" style={{ marginTop: 12 }} onClick={onNovo}>
            + Cadastrar cartão
          </button>
        </Vazio>
      )}
      <ul className="itens">
        {lista.map((c) => (
          <li key={c.id}>
            <button type="button" className="item" onClick={() => setEditar(c)}>
              <span className="ic" aria-hidden>
                {ICONE_TIPO[c.kind]}
              </span>
              <span className="meio">
                <b>{c.name}</b>
                <small>
                  {c.notifyClosing
                    ? `Fecha dia ${c.closingDay} · vence dia ${c.dueDay} · aviso ${c.remindDaysBefore === 0 ? 'no dia do fechamento' : `${c.remindDaysBefore} dia${c.remindDaysBefore === 1 ? '' : 's'} antes`}`
                    : 'Fechamento não cadastrado. Toque para cadastrar.'}
                </small>
                <small style={{ display: 'block' }}>{c.linkedBill ? `🔗 Conta em Contas: ${c.linkedBill}` : 'Sem conta com o mesmo nome em Contas.'}</small>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {editar && <FormCartao c={editar} soCartao onClose={() => setEditar(null)} />}
    </>
  );
}

function Parcelas({ onNovo }: { onNovo: () => void }) {
  const cards = useCards();
  const q = useQuery({ queryKey: ['purchases'], queryFn: () => get<{ month: string; items: Purchase[] }>('/api/purchases') });
  const prev = useQuery({ queryKey: ['purchases', 'forecast'], queryFn: () => get<{ months: ForecastMonth[] }>('/api/forecast') });
  const [aberta, setAberta] = useState<Purchase | null>(null);
  if (q.isLoading || cards.isLoading) return <Loading />;
  if (!q.data || !cards.data) return null;
  const cartaoDe = (id: string) => cards.data!.cards.find((c) => c.id === id);
  const tipoDe = (p: Purchase) => cartaoDe(p.cardId)?.kind ?? 'cartao';
  // Só parcelamentos (2x ou mais). Compra à vista no crédito fica em Gastos, não aqui.
  const ativas = q.data.items.filter((p) => !p.finished && p.installments > 1);
  const mes = q.data.month;
  const proximo = proximoMes(mes);
  const acabamAgora = q.data.items.filter((p) => p.installments > 1 && p.lastMonth === mes);
  const acabamProximo = ativas.filter((p) => p.lastMonth === proximo);
  const falta = ativas.reduce((s, p) => s + p.remainingCents, 0);
  const parcelasFaltam = ativas.reduce((s, p) => s + p.monthsLeft, 0);
  const porMes = ativas.reduce((s, p) => s + (p.currentNumber ? (p.currentAmountCents ?? 0) : 0), 0);

  // Grupos: um por cartão (Nubank, Santander...) e um para carnês e boletos.
  const grupos: { chave: string; titulo: string; ps: Purchase[] }[] = [];
  for (const p of ativas) {
    const c = cartaoDe(p.cardId);
    const carne = semFatura(tipoDe(p));
    const chave = carne ? 'carnes' : p.cardId;
    let g = grupos.find((x) => x.chave === chave);
    if (!g) grupos.push((g = { chave, titulo: carne ? '🧾 Carnês e boletos' : `💳 ${c?.name ?? 'Cartão'}`, ps: [] }));
    g.ps.push(p);
  }
  grupos.sort((a, b) => (a.chave === 'carnes' ? 1 : b.chave === 'carnes' ? -1 : a.titulo.localeCompare(b.titulo)));

  return (
    <>
      <section className="cartao resumo-parcelas" aria-labelledby="t-falta">
        <h2 id="t-falta" className="dica-suave" style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>
          Ainda falta pagar
        </h2>
        <div className="detalhe-valor" style={{ margin: '4px 0' }}>
          {brl(falta)}
        </div>
        <p className="dica-suave" style={{ margin: 0 }}>
          {ativas.length === 0
            ? 'Nenhum parcelamento em andamento.'
            : `${parcelasFaltam} parcela${parcelasFaltam === 1 ? '' : 's'} em ${ativas.length} parcelamento${ativas.length === 1 ? '' : 's'} · ${brl(porMes)} por mês agora`}
        </p>
      </section>
      {(acabamAgora.length > 0 || acabamProximo.length > 0) && (
        <section className="cartao alerta-parcelas" aria-label="Parcelas terminando">
          {acabamAgora.map((p) => (
            <p key={p.id}>
              🏁 <b>{p.description}</b>: {p.currentPaid ? 'última parcela paga. Acabou!' : `última parcela este mês (${brl(p.currentAmountCents ?? 0)}).`}
            </p>
          ))}
          {acabamProximo.map((p) => (
            <p key={p.id}>
              ⏳ <b>{p.description}</b>: acaba mês que vem ({nomeMes(proximo)}).
            </p>
          ))}
        </section>
      )}
      {ativas.length === 0 ? (
        <Vazio icone="🧩">
          Cadastre o que está parcelado: no cartão (só o nome do cartão), em carnê ou em boleto. As parcelas diminuem sozinhas quando a conta é paga em Contas.
          <br />
          <button type="button" className="botao secundario" style={{ marginTop: 12 }} onClick={onNovo}>
            + Cadastrar parcelado
          </button>
        </Vazio>
      ) : (
        <p className="dica-suave">Não precisa marcar nada aqui: quando a conta do cartão, do carnê ou do boleto é paga em Contas, a parcela baixa sozinha.</p>
      )}
      {grupos.map((g) => (
        <Grupo key={g.chave} titulo={g.titulo} qtd={g.ps.length} total={grupos.length > 1 ? g.ps.reduce((t, p) => t + (p.currentAmountCents ?? 0), 0) : undefined} id={`parcelas-${g.chave}`} aberto>
          <ul className="itens">
            {g.ps.map((p) => {
              const c = cartaoDe(p.cardId);
              return (
                <li key={p.id}>
                  <button type="button" className="item" onClick={() => setAberta(p)}>
                    <span className="ic" aria-hidden>
                      {c && semFatura(c.kind) ? ICONE_TIPO[c.kind] : (CATEGORIAS[p.category]?.[0] ?? '🧩')}
                    </span>
                    <span className="meio">
                      <b>{p.description}</b>
                      <small>
                        {p.currentNumber ? `Parcela ${p.currentNumber} de ${p.installments}${p.currentPaid ? ' ✓ paga' : ''}` : `Começa em ${nomeMesCurto(p.firstMonth)}`}
                        {' · '}acaba em {nomeMesCurto(p.lastMonth)}
                        {c && semFatura(c.kind) ? ` · vence dia ${c.dueDay}` : ''}
                      </small>
                      <Barra pct={(p.paidInstallments / p.installments) * 100} />
                    </span>
                    <span className="valor">
                      {brl(p.currentAmountCents ?? Math.round(p.totalCents / p.installments))}
                      <small className={p.monthsLeft <= 1 ? 'verde' : ''}>{p.monthsLeft === 1 ? 'falta 1 parcela' : `faltam ${p.monthsLeft} parcelas`}</small>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </Grupo>
      ))}
      {prev.data && <Previsao meses={prev.data.months} />}
      {aberta && <DetalheCompra p={aberta} card={cartaoDe(aberta.cardId)} onClose={() => setAberta(null)} />}
    </>
  );
}

function DetalheCompra({ p, card, onClose }: { p: Purchase; card?: Card; onClose: () => void }) {
  const { busy, erro, run } = useAcao();
  const [editando, setEditando] = useState(false);
  const carne = !!card && semFatura(card.kind);
  async function adiantar(body: { count?: number; all?: boolean }) {
    if (body.all && !confirm(`Quitar "${p.description}"? As parcelas futuras saem das próximas faturas.`)) return;
    const r = await run(() => post<{ freedCents: number }>(`/api/purchases/${p.id}/prepay`, body), { keys: KEYS_ALL });
    if (r) {
      toast(r.freedCents > 0 ? `Liberou ${brl(r.freedCents)} nas próximas faturas.` : r.freedCents < 0 ? `Desfeito: ${brl(-r.freedCents)} voltaram para as próximas faturas.` : 'Nada para adiantar.');
      onClose();
    }
  }
  if (editando) return <FormEditarParcelado p={p} card={card} onClose={onClose} />;
  return (
    <Folha titulo={p.description} onClose={onClose}>
      <div className="detalhe-valor">{p.currentNumber ? `Parcela ${p.currentNumber} de ${p.installments}` : `${p.installments} parcelas`}</div>
      <div className="detalhe-linha">
        <span>{carne ? NOME_TIPO[card!.kind] : 'Cartão'}</span>
        <span>{card?.name ?? ''}</span>
      </div>
      {carne && (
        <div className="detalhe-linha">
          <span>Vence</span>
          <span>todo dia {card!.dueDay}</span>
        </div>
      )}
      <div className="detalhe-linha">
        <span>Valor da parcela</span>
        <span>{brl(Math.round(p.totalCents / p.installments))}</span>
      </div>
      <div className="detalhe-linha">
        <span>Parcelas pagas</span>
        <span>
          {p.paidInstallments} de {p.installments} · faltam {p.monthsLeft}
        </span>
      </div>
      <div className="detalhe-linha">
        <span>Última parcela</span>
        <span>{nomeMes(p.lastMonth)}</span>
      </div>
      <div className="detalhe-linha">
        <span>Ainda falta pagar</span>
        <b>{brl(p.remainingCents)}</b>
      </div>
      <p className="dica-suave">
        {carne ? `Baixa sozinha quando a conta "${card!.name}" é marcada como paga em Contas.` : `Baixa sozinha quando a conta do cartão "${card?.name ?? ''}" é marcada como paga em Contas (mesmo nome).`}
      </p>
      <Erro msg={erro} />
      {p.installments > 1 && (
        <div className="cartao suave" style={{ marginTop: 14 }}>
          <b>Adiantar ou quitar</b>
          <p className="dica-suave" style={{ margin: '4px 0 8px' }}>
            Adiantar tira as últimas parcelas das próximas faturas e a previsão recalcula na hora.
            {p.prepaid > 0 && ` ${p.prepaid} parcela${p.prepaid === 1 ? '' : 's'} adiantada${p.prepaid === 1 ? '' : 's'}.`}
          </p>
          <div className="grade-2">
            <button type="button" className="botao secundario" disabled={busy || p.finished} onClick={() => adiantar({ count: 1 })}>
              Adiantar 1 parcela
            </button>
            <button type="button" className="botao secundario" disabled={busy || p.finished} onClick={() => adiantar({ all: true })}>
              Quitar tudo
            </button>
          </div>
          {p.prepaid > 0 && (
            <button type="button" className="botao-link" style={{ marginTop: 8 }} disabled={busy} onClick={() => adiantar({ count: -p.prepaid })}>
              Desfazer adiantamento
            </button>
          )}
        </div>
      )}
      <button type="button" className="botao" style={{ marginTop: 14 }} onClick={() => setEditando(true)}>
        ✏️ Editar parcelado
      </button>
      <button
        type="button"
        className="botao perigo"
        style={{ marginTop: 10 }}
        disabled={busy}
        onClick={async () => {
          if (!confirm(`Excluir o parcelado "${p.description}"?${carne ? ' A conta fixa em Contas continua; exclua lá se quiser.' : ''}`)) return;
          if (await run(() => del(`/api/purchases/${p.id}`), { ok: 'Parcelado excluído.', keys: KEYS_ALL })) onClose();
        }}
      >
        Excluir parcelado
      </button>
    </Folha>
  );
}

function FormEditarParcelado({ p, card, onClose }: { p: Purchase; card?: Card; onClose: () => void }) {
  const { busy, erro, setErro, run } = useAcao();
  const cards = useCards();
  const carne = !!card && semFatura(card.kind);
  const [desc, setDesc] = useState(p.description);
  const [cartao, setCartao] = useState(card?.name ?? '');
  const [valor, setValor] = useState<number | null>(Math.round(p.totalCents / p.installments));
  const [atual, setAtual] = useState(String(p.currentNumber ?? 1));
  const [total, setTotal] = useState(String(p.installments));
  const [categoria, setCategoria] = useState(p.category);
  const nomesCartao = cards.data?.cards.filter((c) => !c.archived && !semFatura(c.kind)).map((c) => c.name) ?? [];

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    const n = Number(total);
    const a = Number(atual);
    if (!desc.trim()) return setErro('Diga o que foi parcelado.');
    if (!carne && !cartao.trim()) return setErro('Diga em qual cartão.');
    if (!valor) return setErro('Informe o valor da parcela.');
    if (!n || n < 1 || n > 480) return setErro('Total de parcelas de 1 a 480.');
    if (!a || a < 1 || a > n) return setErro('A parcela atual precisa estar entre 1 e o total.');
    const body = {
      version: p.version,
      description: desc,
      installmentCents: valor,
      installments: n,
      category: categoria,
      ...(atual !== String(p.currentNumber ?? 1) && { currentInstallment: a }),
      ...(!carne && { cardName: cartao }),
    };
    if (await run(() => patch(`/api/purchases/${p.id}`, body), { ok: 'Parcelado atualizado.', keys: KEYS_ALL })) onClose();
  }

  return (
    <Folha titulo="Editar parcelado" onClose={onClose}>
      <form onSubmit={salvar} noValidate>
        <Campo id="ed" label="O que foi parcelado">
          <input id="ed" type="text" maxLength={60} value={desc} onChange={(e) => setDesc(e.target.value)} />
        </Campo>
        {!carne && (
          <Campo id="ecartao" label="Em qual cartão?">
            <input id="ecartao" type="text" list="lista-cartoes-ed" maxLength={40} value={cartao} onChange={(e) => setCartao(e.target.value)} />
            <datalist id="lista-cartoes-ed">
              {nomesCartao.map((n) => (
                <option key={n} value={n} />
              ))}
            </datalist>
          </Campo>
        )}
        <Campo id="ev" label="Valor da parcela">
          <MoneyInput id="ev" value={valor} onChange={setValor} />
        </Campo>
        <div className="grade-2">
          <Campo id="ea" label="Estou na parcela">
            <input id="ea" type="number" inputMode="numeric" min={1} value={atual} onChange={(e) => setAtual(e.target.value)} />
          </Campo>
          <Campo id="et" label="De quantas">
            <input id="et" type="number" inputMode="numeric" min={1} max={480} value={total} onChange={(e) => setTotal(e.target.value)} />
          </Campo>
        </div>
        <Campo id="ecat" label="Categoria">
          <SelectCategoria id="ecat" value={categoria} onChange={setCategoria} />
        </Campo>
        {carne && <p className="dica-suave">O vencimento e o valor da conta em Contas são editados lá, na conta "{card!.name}".</p>}
        <Erro msg={erro} />
        <button type="submit" className="botao" disabled={busy}>
          {busy ? 'Salvando...' : 'Salvar'}
        </button>
      </form>
    </Folha>
  );
}

type TipoParcelado = 'cartao' | 'carne' | 'boleto';

function FormParcelado({ onClose }: { onClose: () => void }) {
  const me = useMe().data!;
  const cards = useCards();
  const contas = useQuery({ queryKey: ['bills', mesAtual()], queryFn: () => get<{ items: { name: string }[] }>(`/api/bills?month=${mesAtual()}`) });
  const { busy, erro, setErro, run } = useAcao();
  const [tipo, setTipo] = useState<TipoParcelado>('cartao');
  const [desc, setDesc] = useState('');
  const [cartao, setCartao] = useState('');
  const [valor, setValor] = useState<number | null>(null);
  const [atual, setAtual] = useState('1');
  const [total, setTotal] = useState('');
  const [dia, setDia] = useState('');
  const [categoria, setCategoria] = useState('outros');
  const [shared, setShared] = useState(!!me.partner);
  const nomesCartao = Array.from(new Set([...(cards.data?.cards.filter((c) => !c.archived && !semFatura(c.kind)).map((c) => c.name) ?? []), ...(contas.data?.items.map((b) => b.name) ?? [])]));

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    const n = Number(total);
    const a = Number(atual);
    const d = Number(dia);
    if (!desc.trim()) return setErro('Diga o que foi parcelado.');
    if (tipo === 'cartao' && !cartao.trim()) return setErro('Diga em qual cartão (ex.: Nubank).');
    if (!valor) return setErro('Informe o valor da parcela.');
    if (!n || n < 1 || n > 480) return setErro('Total de parcelas de 1 a 480.');
    if (!a || a < 1 || a > n) return setErro('A parcela atual precisa estar entre 1 e o total.');
    if (tipo !== 'cartao' && (!d || d < 1 || d > 31)) return setErro('Dia do vencimento de 1 a 31.');
    const body = {
      kind: tipo,
      description: desc,
      installmentCents: valor,
      installments: n,
      currentInstallment: a,
      category: categoria,
      shared,
      ...(tipo === 'cartao' ? { cardName: cartao } : { dueDay: d }),
    };
    if (await run(() => post('/api/parcelados', body), { ok: tipo === 'cartao' ? 'Parcelado cadastrado.' : 'Parcelado cadastrado. A conta fixa já está em Contas.', keys: KEYS_ALL })) onClose();
  }

  return (
    <Folha titulo="Novo parcelado" onClose={onClose}>
      <form onSubmit={salvar} noValidate>
        <div className="campo">
          <span className="rotulo">Como é pago</span>
          <Escolha
            label="Como é pago"
            value={tipo}
            onChange={setTipo}
            options={[
              ['cartao', '💳 Cartão'],
              ['carne', '🧾 Carnê'],
              ['boleto', '📄 Boleto'],
            ]}
          />
        </div>
        <Campo id="pd" label="O que foi parcelado">
          <input id="pd" type="text" maxLength={60} value={desc} placeholder={tipo === 'cartao' ? 'Ex.: Geladeira' : 'Ex.: Armário da cozinha'} onChange={(e) => setDesc(e.target.value)} />
        </Campo>
        {tipo === 'cartao' && (
          <Campo id="pcartao" label="Em qual cartão?" dica="Use o mesmo nome da conta do cartão em Contas (ex.: Nubank). Quando ela for paga, a parcela baixa sozinha.">
            <input id="pcartao" type="text" list="lista-cartoes" maxLength={40} value={cartao} placeholder="Ex.: Nubank, Santander" onChange={(e) => setCartao(e.target.value)} />
            <datalist id="lista-cartoes">
              {nomesCartao.map((n) => (
                <option key={n} value={n} />
              ))}
            </datalist>
          </Campo>
        )}
        <Campo id="pv" label="Valor da parcela">
          <MoneyInput id="pv" value={valor} onChange={setValor} />
        </Campo>
        <div className="grade-2">
          <Campo id="pa" label="Estou na parcela">
            <input id="pa" type="number" inputMode="numeric" min={1} value={atual} onChange={(e) => setAtual(e.target.value)} />
          </Campo>
          <Campo id="pt" label="De quantas">
            <input id="pt" type="number" inputMode="numeric" min={1} max={480} value={total} placeholder="Ex.: 12" onChange={(e) => setTotal(e.target.value)} />
          </Campo>
        </div>
        {tipo !== 'cartao' && (
          <Campo id="pdia" label="Vence todo dia" dica="Já cria a conta fixa em Contas (ou liga na que tiver o mesmo nome). Ao marcar como paga lá, a parcela baixa aqui.">
            <input id="pdia" type="number" inputMode="numeric" min={1} max={31} value={dia} placeholder="15" onChange={(e) => setDia(e.target.value)} />
          </Campo>
        )}
        <Campo id="pcat" label="Categoria">
          <SelectCategoria id="pcat" value={categoria} onChange={setCategoria} />
        </Campo>
        <QuemVe me={me} shared={shared} onChange={setShared} />
        <Erro msg={erro} />
        <button type="submit" className="botao" disabled={busy}>
          {busy ? 'Salvando...' : 'Cadastrar parcelado'}
        </button>
      </form>
    </Folha>
  );
}

export function FormCartao({ c, onClose, tipoInicial, soCartao }: { c: Card | null; onClose: () => void; tipoInicial?: Card['kind']; soCartao?: boolean }) {
  const me = useMe().data!;
  const { busy, erro, setErro, run } = useAcao();
  const [nome, setNome] = useState(c?.name ?? '');
  const [tipo, setTipo] = useState<Card['kind']>(c?.kind ?? tipoInicial ?? 'cartao');
  const semFechamento = !!c && !c.notifyClosing && !semFatura(c.kind);
  const [fecha, setFecha] = useState(semFechamento ? '' : String(c?.closingDay ?? ''));
  const [vence, setVence] = useState(semFechamento ? '' : String(c?.dueDay ?? ''));
  const [limite, setLimite] = useState<number | null>(c?.limitCents ?? null);
  const [aviso, setAviso] = useState(String(c?.remindDaysBefore ?? 3));
  const [shared, setShared] = useState(c?.shared ?? false);
  const dono = !c || c.ownerId === me.user.id;

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    const v = Number(vence);
    const f = semFatura(tipo) ? v : Number(fecha);
    if (!nome.trim()) return setErro('Dê um nome.');
    if (!f || f < 1 || f > 31 || !v || v < 1 || v > 31) return setErro(semFatura(tipo) ? 'Dia do vencimento de 1 a 31.' : 'Dias de fechamento e vencimento de 1 a 31.');
    const body = {
      name: nome,
      kind: tipo,
      closingDay: f,
      dueDay: v,
      limitCents: limite || null,
      remindDaysBefore: Number(aviso),
      shared,
    };
    const ok = c
      ? await run(() => patch(`/api/cards/${c.id}`, { ...body, version: c.version }), { ok: 'Atualizado.', keys: KEYS })
      : await run(() => post('/api/cards', body), {
          ok: 'Cadastrado.',
          keys: KEYS,
        });
    if (ok) onClose();
  }

  return (
    <Folha titulo={c ? 'Editar' : soCartao ? 'Novo cartão' : 'Novo cartão ou carnê'} onClose={onClose}>
      <form onSubmit={salvar} noValidate>
        <div className="campo">
          <span className="rotulo">Tipo</span>
          <Escolha label="Tipo" value={tipo} onChange={setTipo} options={soCartao ? TIPOS.filter(([k]) => !semFatura(k)) : TIPOS} />
        </div>
        <Campo id="cn" label={semFatura(tipo) ? 'Nome (loja ou carnê)' : 'Nome do cartão'}>
          <input
            id="cn"
            type="text"
            maxLength={40}
            value={nome}
            placeholder={semFatura(tipo) ? 'Ex.: Carnê da loja de móveis' : tipo === 'terceiro' ? 'Ex.: Cartão da tia' : 'Ex.: Nubank, Inter'}
            onChange={(e) => setNome(e.target.value)}
          />
        </Campo>
        <div className="grade-2">
          {!semFatura(tipo) && (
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
        <Campo id="ca" label={semFatura(tipo) ? 'Aviso da parcela no celular' : 'Aviso antes do fechamento'}>
          <select id="ca" value={aviso} onChange={(e) => setAviso(e.target.value)}>
            <option value="0">{semFatura(tipo) ? 'Só no dia do vencimento' : 'Só no dia do fechamento'}</option>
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
              if (
                await run(() => del(`/api/cards/${c.id}`), {
                  ok: 'Cartão arquivado.',
                  keys: KEYS,
                })
              )
                onClose();
            }}
          >
            Arquivar
          </button>
        )}
      </form>
    </Folha>
  );
}
