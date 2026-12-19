import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { del, get, patch, post } from '../api';
import { useMe } from '../hooks';
import { Loading } from '../components/Layout';
import { ICONE_TIPO, useCards } from './Cards';
import {
  Anexos,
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
  FORMAS,
  hojeSP,
  MoneyInput,
  nomeMes,
  pessoa,
  QuemVe,
  SelectCategoria,
  SeletorMes,
  useAcao,
  useMes,
  Vazio,
  type Anexo,
} from '../ui';

interface BillItem {
  id: string;
  name: string;
  ownerId: string;
  shared: boolean;
  category: string;
  paymentMethod: string;
  dueDay: number;
  defaultAmountCents: number;
  remindDaysBefore: number;
  startMonth: string;
  endMonth: string | null;
  notes: string | null;
  cardId: string | null;
  version: number;
  month: {
    id: string;
    month: string;
    amountCents: number;
    dueDate: string;
    paidAt: string | null;
    paidBy: string | null;
    paidAmountCents: number | null;
    status: 'paga' | 'atrasada' | 'vence_hoje' | 'a_vencer';
    version: number;
    attachments: Anexo[];
  };
}
interface BillsResponse {
  month: string;
  items: BillItem[];
  totals: { totalCents: number; paidCents: number; pendingCents: number; count: number; paidCount: number };
  archived: { id: string; name: string }[];
}

const KEYS = [['bills']];

export function statusTexto(s: BillItem['month']['status'], due: string) {
  if (s === 'paga') return 'Paga';
  if (s === 'atrasada') {
    const d = -diasAte(due);
    return `Atrasada há ${d} ${d === 1 ? 'dia' : 'dias'}`;
  }
  if (s === 'vence_hoje') return 'Vence hoje';
  const d = diasAte(due);
  return d === 1 ? 'Vence amanhã' : `Vence em ${d} dias`;
}

export function Bills() {
  const me = useMe().data!;
  const [mes, setMes] = useMes();
  const [sp, setSp] = useSearchParams();
  const q = useQuery({ queryKey: ['bills', mes], queryFn: () => get<BillsResponse>(`/api/bills?month=${mes}`) });
  const [aberta, setAberta] = useState<string | null>(sp.get('conta'));
  const [form, setForm] = useState<BillItem | 'nova' | null>(null);

  useEffect(() => {
    const c = sp.get('conta');
    if (c) {
      setAberta(c);
      const n = new URLSearchParams(sp);
      n.delete('conta');
      setSp(n, { replace: true });
    }
  }, [sp, setSp]);

  const data = q.data;
  const atual = data?.items.find((i) => i.id === aberta) ?? null;
  const grupos = data
    ? [
        ['Atrasadas', data.items.filter((i) => i.month.status === 'atrasada')],
        ['A pagar', data.items.filter((i) => i.month.status === 'vence_hoje' || i.month.status === 'a_vencer')],
        ['Pagas', data.items.filter((i) => i.month.status === 'paga')],
      ] as const
    : [];

  return (
    <>
      <Cabecalho
        titulo="Contas do mês"
        sub="Fixas, com vencimento e comprovante"
        acao={
          <button type="button" className="botao pequeno" onClick={() => setForm('nova')}>
            + Nova conta
          </button>
        }
      />
      <SeletorMes mes={mes} onChange={setMes} />
      {q.isLoading && <Loading />}
      {data && (
        <>
          <div className="resumo">
            <div>
              <small>Total</small>
              <b>{brl(data.totals.totalCents)}</b>
            </div>
            <div className="ok">
              <small>Pago</small>
              <b>{brl(data.totals.paidCents)}</b>
            </div>
            <div className={data.totals.pendingCents > 0 ? 'ruim' : ''}>
              <small>Falta pagar</small>
              <b>{brl(data.totals.pendingCents)}</b>
            </div>
          </div>
          {data.items.length === 0 && (
            <Vazio icone="🧾">
              Nenhuma conta em {nomeMes(mes)}. Cadastre aluguel, luz, internet e outras contas fixas: elas se repetem todo mês e você recebe aviso no celular antes do vencimento.
            </Vazio>
          )}
          {grupos.map(([titulo, lista]) =>
            lista.length ? (
              <section key={titulo}>
                <h2 className="grupo-titulo">
                  {titulo} ({lista.length})
                </h2>
                <ul className="itens">
                  {lista.map((b) => (
                    <li key={b.id}>
                      <button type="button" className={`item ${b.month.status}`} onClick={() => setAberta(b.id)}>
                        <span className="ic" aria-hidden>
                          {CATEGORIAS[b.category]?.[0] ?? '🧾'}
                        </span>
                        <span className="meio">
                          <b>{b.name}</b>
                          <small>
                            <span className={`st ${b.month.status}`}>{statusTexto(b.month.status, b.month.dueDate)}</span> · dia {diaMes(b.month.dueDate)}
                            {b.month.attachments.length > 0 && ' · 📎'}
                          </small>
                        </span>
                        <span className="valor">
                          {brl(b.month.paidAmountCents ?? b.month.amountCents)}
                          <small>
                            <Dono me={me} id={b.ownerId} shared={b.shared} />
                          </small>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null,
          )}
          {data.archived.length > 0 && <Arquivadas items={data.archived} />}
        </>
      )}
      {atual && <Detalhe b={atual} mes={mes} onClose={() => setAberta(null)} onEdit={() => setForm(atual)} />}
      {form && <FormConta b={form === 'nova' ? null : form} mes={mes} onClose={() => setForm(null)} />}
    </>
  );
}

function Arquivadas({ items }: { items: { id: string; name: string }[] }) {
  const { busy, run } = useAcao();
  return (
    <details className="cartao suave">
      <summary>Contas excluídas ({items.length})</summary>
      <ul className="lista">
        {items.map((a) => (
          <li key={a.id}>
            <span style={{ flex: 1 }}>{a.name}</span>
            <button type="button" className="botao texto" disabled={busy} onClick={() => run(() => post(`/api/bills/${a.id}/restore`), { ok: 'Conta restaurada.', keys: KEYS })}>
              Restaurar
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

function Detalhe({ b, mes, onClose, onEdit }: { b: BillItem; mes: string; onClose: () => void; onEdit: () => void }) {
  const me = useMe().data!;
  const { busy, erro, run } = useAcao();
  const [pagando, setPagando] = useState(false);
  const [valorPago, setValorPago] = useState<number | null>(b.month.amountCents);
  const [dataPago, setDataPago] = useState(hojeSP());
  const [valorMes, setValorMes] = useState<number | null>(null);
  const quemPagou = pessoa(me, b.month.paidBy);
  const m = b.month;

  return (
    <Folha titulo={b.name} onClose={onClose}>
      <div className="detalhe-valor">{brl(m.paidAmountCents ?? m.amountCents)}</div>
      <p>
        <span className={`st ${m.status}`}>{statusTexto(m.status, m.dueDate)}</span>
      </p>
      <div className="detalhe-linha">
        <span>Vencimento</span>
        <span>{diaMes(m.dueDate)}</span>
      </div>
      {m.paidAt && (
        <div className="detalhe-linha">
          <span>Pago em</span>
          <span>
            {diaMes(m.paidAt)}
            {quemPagou && me.partner ? ` por ${quemPagou.displayName}` : ''}
          </span>
        </div>
      )}
      <div className="detalhe-linha">
        <span>Categoria</span>
        <span>{CATEGORIAS[b.category]?.join(' ')}</span>
      </div>
      <div className="detalhe-linha">
        <span>Forma de pagamento</span>
        <span>{FORMAS[b.paymentMethod]}</span>
      </div>
      <div className="detalhe-linha">
        <span>Aviso no celular</span>
        <span>{b.remindDaysBefore === 0 ? 'no dia' : `${b.remindDaysBefore} ${b.remindDaysBefore === 1 ? 'dia' : 'dias'} antes`}</span>
      </div>
      {me.partner && (
        <div className="detalhe-linha">
          <span>Quem vê</span>
          <Dono me={me} id={b.ownerId} shared={b.shared} />
        </div>
      )}
      <Ligada b={b} />
      {b.notes && <p className="dica-suave">{b.notes}</p>}

      <h3 style={{ marginTop: 16 }}>Comprovante</h3>
      <Anexos kind="bill_month" refId={m.id} items={m.attachments} keys={KEYS} />

      <Erro msg={erro} />
      <div className="pilha">
        {!m.paidAt && !pagando && (
          <button type="button" className="botao" disabled={busy} onClick={() => run(() => post(`/api/bills/${b.id}/months/${mes}/pay`, {}), { ok: 'Conta marcada como paga.', keys: KEYS })}>
            ✓ Marcar como paga
          </button>
        )}
        {!m.paidAt && !pagando && (
          <button type="button" className="botao secundario" onClick={() => setPagando(true)}>
            Paguei outro valor ou em outra data
          </button>
        )}
        {pagando && (
          <div className="cartao suave">
            <Campo id="vp" label="Valor pago">
              <MoneyInput id="vp" value={valorPago} onChange={setValorPago} />
            </Campo>
            <Campo id="dp" label="Data do pagamento">
              <input id="dp" type="date" value={dataPago} onChange={(e) => setDataPago(e.target.value)} />
            </Campo>
            <button
              type="button"
              className="botao"
              disabled={busy || !valorPago}
              onClick={() => run(() => post(`/api/bills/${b.id}/months/${mes}/pay`, { paidAmountCents: valorPago, paidAt: dataPago }), { ok: 'Conta marcada como paga.', keys: KEYS })}
            >
              Salvar pagamento
            </button>
          </div>
        )}
        {m.paidAt && (
          <button type="button" className="botao secundario" disabled={busy} onClick={() => run(() => post(`/api/bills/${b.id}/months/${mes}/unpay`), { ok: 'Pagamento desfeito.', keys: KEYS })}>
            Desfazer pagamento
          </button>
        )}
        {!m.paidAt && (
          <details>
            <summary className="botao-link">Valor diferente só neste mês</summary>
            <div style={{ marginTop: 10 }}>
              <MoneyInput id="vm" value={valorMes} onChange={setValorMes} placeholder={(m.amountCents / 100).toFixed(2).replace('.', ',')} />
              <button
                type="button"
                className="botao secundario"
                style={{ marginTop: 8 }}
                disabled={busy || valorMes == null}
                onClick={() => run(() => patch(`/api/bills/${b.id}/months/${mes}`, { amountCents: valorMes, version: m.version }), { ok: 'Valor do mês atualizado.', keys: KEYS })}
              >
                Salvar valor de {nomeMes(mes, false)}
              </button>
            </div>
          </details>
        )}
        <div className="linha-botoes">
          <button type="button" className="botao secundario" onClick={onEdit}>
            Editar conta
          </button>
          <button
            type="button"
            className="botao perigo"
            disabled={busy}
            onClick={async () => {
              if (!confirm(`Excluir "${b.name}"? Ela sai deste mês e dos próximos. Os meses anteriores continuam no histórico.`)) return;
              await run(() => del(`/api/bills/${b.id}`), { ok: 'Conta excluída.', keys: KEYS });
              onClose();
            }}
          >
            Excluir
          </button>
        </div>
      </div>
    </Folha>
  );
}

/** Cartão/carnê ligado (escolhido ou pelo mesmo nome). */
function useLigado(cardId: string | null, nome: string) {
  const cards = useCards().data?.cards.filter((c) => !c.archived) ?? [];
  return cardId ? cards.find((c) => c.id === cardId) : cards.find((c) => c.name.trim().toLowerCase() === nome.trim().toLowerCase());
}

function Ligada({ b }: { b: BillItem }) {
  const c = useLigado(b.cardId, b.name);
  if (!c) return null;
  return (
    <div className="detalhe-linha">
      <span>Paga a fatura/carnê</span>
      <span>
        {ICONE_TIPO[c.kind]} {c.name}
      </span>
    </div>
  );
}

function FormConta({ b, mes, onClose }: { b: BillItem | null; mes: string; onClose: () => void }) {
  const me = useMe().data!;
  const { busy, erro, setErro, run } = useAcao();
  const [nome, setNome] = useState(b?.name ?? '');
  const [valor, setValor] = useState<number | null>(b?.defaultAmountCents ?? null);
  const [dia, setDia] = useState(String(b?.dueDay ?? ''));
  const [categoria, setCategoria] = useState(b?.category ?? 'moradia');
  const [forma, setForma] = useState(b?.paymentMethod ?? 'boleto');
  const [aviso, setAviso] = useState(String(b?.remindDaysBefore ?? 2));
  const [shared, setShared] = useState(b?.shared ?? !!me.partner);
  const [temFim, setTemFim] = useState(!!b?.endMonth);
  const [fim, setFim] = useState(b?.endMonth ?? '');
  const [notas, setNotas] = useState(b?.notes ?? '');
  const [cardId, setCardId] = useState<string>(b?.cardId ?? '');
  const cartoes = useCards().data?.cards.filter((c) => !c.archived) ?? [];
  const ligadoPorNome = !cardId ? cartoes.find((c) => c.name.trim().toLowerCase() === nome.trim().toLowerCase()) : undefined;

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    const d = Number(dia);
    if (!nome.trim()) return setErro('Dê um nome para a conta.');
    if (valor == null) return setErro('Informe o valor.');
    if (!d || d < 1 || d > 31) return setErro('Dia do vencimento de 1 a 31.');
    const body = {
      name: nome,
      amountCents: valor,
      dueDay: d,
      category: categoria,
      paymentMethod: forma,
      remindDaysBefore: Number(aviso),
      shared,
      endMonth: temFim && fim ? fim : null,
      notes: notas.trim() || null,
      cardId: cardId || null,
    };
    const ok = b
      ? await run(() => patch(`/api/bills/${b.id}`, { ...body, version: b.version }), { ok: 'Conta atualizada.', keys: KEYS })
      : await run(() => post('/api/bills', { ...body, startMonth: mes }), { ok: 'Conta cadastrada.', keys: KEYS });
    if (ok) onClose();
  }

  return (
    <Folha titulo={b ? 'Editar conta' : 'Nova conta'} onClose={onClose}>
      <form onSubmit={salvar} noValidate>
        <Campo id="nome" label="Nome da conta">
          <input id="nome" type="text" value={nome} maxLength={60} placeholder="Ex.: Aluguel, Luz, Internet" onChange={(e) => setNome(e.target.value)} />
        </Campo>
        <div className="grade-2">
          <Campo id="valor" label="Valor">
            <MoneyInput id="valor" value={valor} onChange={setValor} />
          </Campo>
          <Campo id="dia" label="Vence todo dia">
            <input id="dia" type="number" inputMode="numeric" min={1} max={31} value={dia} placeholder="10" onChange={(e) => setDia(e.target.value)} />
          </Campo>
        </div>
        {b && <p className="dica-suave">Mudanças de valor e vencimento valem deste mês em diante. Meses já pagos não mudam.</p>}
        <Campo id="cat" label="Categoria">
          <SelectCategoria id="cat" value={categoria} onChange={setCategoria} />
        </Campo>
        <Campo id="forma" label="Forma de pagamento" dica={forma === 'credito' ? 'Conta no crédito entra aqui. Não lance de novo em Gastos para não contar em dobro.' : undefined}>
          <select id="forma" value={forma} onChange={(e) => setForma(e.target.value)}>
            {Object.entries(FORMAS).map(([k, t]) => (
              <option key={k} value={k}>
                {t}
              </option>
            ))}
          </select>
        </Campo>
        {cartoes.length > 0 && (
          <Campo
            id="ligada"
            label="Esta conta paga a fatura ou carnê de"
            dica={
              cardId || ligadoPorNome
                ? `Pagar esta conta dá baixa ${ligadoPorNome ? `em "${ligadoPorNome.name}" (mesmo nome)` : 'na fatura/carnê'} e as parcelas diminuem sozinhas. O valor não conta em dobro.`
                : 'Use quando a conta fixa for o valor da fatura do cartão ou de um carnê (ex.: apartamento).'
            }
          >
            <select id="ligada" value={cardId} onChange={(e) => setCardId(e.target.value)}>
              <option value="">{ligadoPorNome ? `Automático: ${ligadoPorNome.name}` : 'Nenhum'}</option>
              {cartoes.map((c) => (
                <option key={c.id} value={c.id}>
                  {ICONE_TIPO[c.kind]} {c.name}
                </option>
              ))}
            </select>
          </Campo>
        )}
        <Campo id="aviso" label="Aviso no celular">
          <select id="aviso" value={aviso} onChange={(e) => setAviso(e.target.value)}>
            <option value="0">Só no dia do vencimento</option>
            <option value="1">1 dia antes</option>
            <option value="2">2 dias antes</option>
            <option value="3">3 dias antes</option>
            <option value="5">5 dias antes</option>
            <option value="7">7 dias antes</option>
          </select>
        </Campo>
        <QuemVe me={me} shared={shared} onChange={setShared} disabled={!!b && b.ownerId !== me.user.id} />
        <div className="campo">
          <span className="rotulo">Até quando</span>
          <Escolha
            label="Até quando"
            value={temFim ? 's' : 'n'}
            onChange={(v) => setTemFim(v === 's')}
            options={[
              ['n', 'Todo mês, sem fim'],
              ['s', 'Até um mês específico'],
            ]}
          />
          {temFim && <input aria-label="Último mês" type="month" value={fim} min={mes} onChange={(e) => setFim(e.target.value)} />}
        </div>
        <Campo id="notas" label="Observação (opcional)">
          <textarea id="notas" maxLength={300} value={notas} onChange={(e) => setNotas(e.target.value)} />
        </Campo>
        <Erro msg={erro} />
        <button type="submit" className="botao" disabled={busy}>
          {busy ? 'Salvando...' : b ? 'Salvar' : 'Cadastrar conta'}
        </button>
      </form>
    </Folha>
  );
}
