import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, get, post } from '../api';
import { brl, Campo, diaMes, Erro, Grupo, mesAtual, nomeMes, somaMes } from '../ui';

interface Item {
  kind: string;
  id: string;
  description: string;
  number: number | null;
  of: number | null;
  amountCents: number;
  source: string;
}
interface Linha {
  date: string;
  title: string;
  amountCents: number;
  number: number | null;
  of: number | null;
}
interface Resultado {
  cardName: string;
  month: string;
  statementTotalCents: number;
  systemTotalCents: number;
  diffCents: number;
  matched: { item: Item; line: Linha; note: string | null }[];
  extraInSystem: Item[];
  missingInSystem: Linha[];
  credits: Linha[];
}

const descItem = (i: Item) => (i.kind === 'parcela' ? `parcela ${i.number} de ${i.of}` : i.kind === 'compra' ? 'compra no crédito' : 'assinatura');

/** Envia o arquivo da fatura do banco (CSV) e mostra o que bate, o que sobra no sistema e o que falta lançar. */
export function CompararExtrato() {
  const cartoes = useQuery({ queryKey: ['cards', 'comparar'], queryFn: () => get<{ cards: { id: string; name: string; kind: string; archived: boolean }[] }>('/api/cards') });
  const lista = (cartoes.data?.cards ?? []).filter((c) => !c.archived && (c.kind === 'cartao' || c.kind === 'terceiro'));
  const [cardId, setCardId] = useState('');
  const [mes, setMes] = useState(somaMes(mesAtual(), 1));
  const [res, setRes] = useState<Resultado | null>(null);
  const [erro, setErro] = useState('');
  const [busy, setBusy] = useState(false);
  const [texto, setTexto] = useState('');
  const [tirar, setTirar] = useState<Set<string>>(new Set());
  const [lancar, setLancar] = useState<Set<number>>(new Set());
  const [confirmando, setConfirmando] = useState(false);
  const [feito, setFeito] = useState('');
  const qc = useQueryClient();

  async function comparar(csv: string, mesArq: string) {
    const r = await post<Resultado>('/api/check/statement', { cardId: escolhido, month: mesArq, csv });
    setRes(r);
    setTirar(new Set(r.extraInSystem.filter((i) => i.kind !== 'assinatura').map((i) => i.id)));
    setLancar(new Set(r.missingInSystem.map((_, k) => k)));
    setConfirmando(false);
  }

  async function ajustar() {
    if (!res) return;
    setBusy(true);
    setErro('');
    try {
      const renumber = res.matched
        .filter((x) => x.item.kind === 'parcela' && x.line.number && x.line.of === x.item.of && x.line.number !== x.item.number)
        .map((x) => ({ purchaseId: x.item.id, number: x.line.number! }));
      const r = await post<{ removed: number; added: number; renumbered: number }>('/api/check/statement/apply', {
        cardId: escolhido,
        month: res.month,
        remove: [...tirar],
        renumber,
        add: res.missingInSystem.filter((_, k) => lancar.has(k)).map((l) => ({ title: l.title.slice(0, 60), date: l.date, amountCents: l.amountCents, number: l.number, of: l.of })),
      });
      setFeito(`Pronto: ${r.removed} tirado(s), ${r.added} lançado(s), ${r.renumbered} parcela(s) corrigida(s).`);
      for (const k of ['cards', 'purchases', 'expenses', 'bills', 'dashboard', 'check']) void qc.invalidateQueries({ queryKey: [k] });
      await comparar(texto, res.month);
    } catch (e) {
      setErro(e instanceof ApiError ? e.message : 'Não consegui ajustar.');
    } finally {
      setBusy(false);
    }
  }
  const escolhido = cardId || lista[0]?.id || '';

  async function enviar(file: File) {
    setErro('');
    setRes(null);
    const m = file.name.match(/(\d{4})-(\d{2})-\d{2}/);
    const mesArq = m ? `${m[1]}-${m[2]}` : mes;
    if (m) setMes(mesArq);
    setBusy(true);
    try {
      const csv = await file.text();
      setTexto(csv);
      setFeito('');
      await comparar(csv, mesArq);
    } catch (e) {
      setErro(e instanceof ApiError ? e.message : 'Não consegui ler o arquivo.');
    } finally {
      setBusy(false);
    }
  }

  if (!lista.length) return null;
  return (
    <section className="cartao" aria-labelledby="t-extrato">
      <h2 id="t-extrato">📄 Comparar com a fatura do banco</h2>
      <p className="dica-suave">No app do banco, exporte a fatura em CSV (no Nubank: Fatura › Exportar fatura) e envie aqui. Primeiro eu só comparo; nada muda até você confirmar o ajuste.</p>
      {lista.length > 1 && (
        <Campo id="ext-cartao" label="Cartão">
          <select id="ext-cartao" value={escolhido} onChange={(e) => setCardId(e.target.value)}>
            {lista.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Campo>
      )}
      <Campo id="ext-mes" label="Fatura que vence em" dica="Se o nome do arquivo tiver a data (ex.: Nubank_2027-01-13), uso ela.">
        <input id="ext-mes" type="month" value={mes} onChange={(e) => setMes(e.target.value)} />
      </Campo>
      <label className="botao secundario" style={{ display: 'block', textAlign: 'center' }}>
        {busy ? 'Comparando...' : 'Escolher arquivo da fatura (.csv)'}
        <input
          type="file"
          accept=".csv,text/csv,text/plain"
          aria-label="Arquivo da fatura"
          style={{ display: 'none' }}
          disabled={busy}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void enviar(f);
            e.target.value = '';
          }}
        />
      </label>
      <Erro msg={erro} />
      {res && (
        <div style={{ marginTop: 12 }}>
          <h3 style={{ marginTop: 0 }}>
            {res.cardName} · fatura de {nomeMes(res.month, false)}
          </h3>
          <div className="resumo resumo-3" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
            <div>
              <small>Banco</small>
              <b>{brl(res.statementTotalCents)}</b>
            </div>
            <div>
              <small>Sistema</small>
              <b>{brl(res.systemTotalCents)}</b>
            </div>
            <div className={res.diffCents === 0 ? 'ok' : ''}>
              <small>Diferença</small>
              <b className={res.diffCents === 0 ? 'verde' : 'vermelho'}>{res.diffCents > 0 ? '+' : ''}{brl(res.diffCents)}</b>
            </div>
          </div>
          <p className="dica-suave">
            {res.diffCents === 0
              ? 'Tudo bate ✓'
              : res.diffCents > 0
                ? `O sistema está ${brl(res.diffCents)} acima do banco. Veja "A mais no sistema" abaixo: costuma ser algo lançado duas vezes ou com valor errado.`
                : `O sistema está ${brl(-res.diffCents)} abaixo do banco. Veja "Falta lançar" abaixo.`}
          </p>
          {res.extraInSystem.length > 0 && (
            <Grupo id="ext-amais" titulo="⚠️ A mais no sistema (não está no banco)" qtd={res.extraInSystem.length} total={res.extraInSystem.reduce((s, i) => s + i.amountCents, 0)} tom="alerta" aberto>
              <ul className="lista">
                {res.extraInSystem.map((i) => (
                  <li key={`${i.kind}-${i.id}`} className="item">
                    {i.kind !== 'assinatura' && (
                      <input
                        type="checkbox"
                        aria-label={`Tirar ${i.description}`}
                        checked={tirar.has(i.id)}
                        onChange={(e) => {
                          const n = new Set(tirar);
                          if (e.target.checked) n.add(i.id);
                          else n.delete(i.id);
                          setTirar(n);
                        }}
                      />
                    )}
                    <div style={{ flex: 1 }}>
                      <b className="vermelho">{i.description}</b>
                      <br />
                      <small className="dica-suave">
                        {descItem(i)} · lançado em {i.source}
                      </small>
                    </div>
                    <b>{brl(i.amountCents)}</b>
                  </li>
                ))}
              </ul>
              <p className="dica-suave">Marcados saem do sistema no ajuste. Desmarque o que for compra nova, feita depois de exportar a fatura.{res.extraInSystem.some((i) => i.kind === 'assinatura') ? ' Assinatura se ajusta na aba Assinaturas.' : ''}</p>
            </Grupo>
          )}
          {res.missingInSystem.length > 0 && (
            <Grupo id="ext-falta" titulo="➕ Falta lançar no sistema" qtd={res.missingInSystem.length} total={res.missingInSystem.reduce((s, l) => s + l.amountCents, 0)} aberto>
              <ul className="lista">
                {res.missingInSystem.map((l, k) => (
                  <li key={k} className="item">
                    <input
                      type="checkbox"
                      aria-label={`Lançar ${l.title}`}
                      checked={lancar.has(k)}
                      onChange={(e) => {
                        const n = new Set(lancar);
                        if (e.target.checked) n.add(k);
                        else n.delete(k);
                        setLancar(n);
                      }}
                    />
                    <div style={{ flex: 1 }}>
                      <b>{l.title}</b>
                      <br />
                      <small className="dica-suave">
                        {l.date ? diaMes(l.date) : ''}
                        {l.of ? ` · parcela ${l.number} de ${l.of}` : ''}
                      </small>
                    </div>
                    <b>{brl(l.amountCents)}</b>
                  </li>
                ))}
              </ul>
            </Grupo>
          )}
          {res.matched.length > 0 && (
            <Grupo id="ext-batem" titulo="✓ Batem" qtd={res.matched.length} total={res.matched.reduce((s, x) => s + x.item.amountCents, 0)} tom="ok" aberto={res.matched.some((x) => x.note)}>
              <ul className="lista">
                {res.matched.map((x) => (
                  <li key={`${x.item.kind}-${x.item.id}`} className="item">
                    <div style={{ flex: 1 }}>
                      <b>{x.item.description}</b>
                      <br />
                      <small className="dica-suave">
                        no banco: {x.line.title}
                        {x.note && <span className="vermelho"> · ⚠️ {x.note}</span>}
                      </small>
                    </div>
                    <b>{brl(x.item.amountCents)}</b>
                  </li>
                ))}
              </ul>
            </Grupo>
          )}
          {(() => {
            const renum = res.matched.filter((x) => x.item.kind === 'parcela' && x.line.number && x.line.of === x.item.of && x.line.number !== x.item.number).length;
            const total = tirar.size + lancar.size + renum;
            if (!total) return feito ? <p className="verde">{feito}</p> : null;
            return (
              <div className="cartao suave" style={{ marginTop: 12 }}>
                <b>Ajustar para bater com o banco</b>
                <p className="dica-suave" style={{ marginBottom: 8 }}>
                  {[tirar.size && `tirar ${tirar.size}`, lancar.size && `lançar ${lancar.size}`, renum && `corrigir o nº de ${renum} parcela(s)`].filter(Boolean).join(', ')}. O que sair vai para o histórico, como apagar pela tela.
                </p>
                {!confirmando ? (
                  <button type="button" className="botao" disabled={busy} onClick={() => setConfirmando(true)}>
                    Ajustar ({total} {total === 1 ? 'mudança' : 'mudanças'})
                  </button>
                ) : (
                  <div className="pilha">
                    <button type="button" className="botao" disabled={busy} onClick={() => void ajustar()}>
                      {busy ? 'Ajustando...' : 'Confirmar ajuste'}
                    </button>
                    <button type="button" className="botao secundario" disabled={busy} onClick={() => setConfirmando(false)}>
                      Cancelar
                    </button>
                  </div>
                )}
                {feito && <p className="verde">{feito}</p>}
              </div>
            );
          })()}
          {res.credits.length > 0 && (
            <Grupo id="ext-creditos" titulo="↩️ Estornos e créditos do banco" qtd={res.credits.length} total={res.credits.reduce((s, l) => s + l.amountCents, 0)}>
              <ul className="lista">
                {res.credits.map((l, k) => (
                  <li key={k} className="item">
                    <div style={{ flex: 1 }}>
                      <b>{l.title}</b>
                    </div>
                    <b>{brl(l.amountCents)}</b>
                  </li>
                ))}
              </ul>
            </Grupo>
          )}
        </div>
      )}
    </section>
  );
}
