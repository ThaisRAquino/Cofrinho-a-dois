import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, post, put } from '../api';
import { useMe } from '../hooks';
import { Cabecalho, Escolha, Folha, Interruptor, nomeMes } from '../ui';
import { toast } from '../components/Layout';
import { Avatar } from '../components/Avatar';
import { Boneco, enviarPacote, Moldura, useBoneco, useChibi, type ChibiDados, type ItemLoja } from '../chibi/Chibi';
import { Moeda } from '../chibi/Reacoes';
import { acessorio, FUNDOS, MOLDURAS } from '../chibi/itens';
import type { Look } from '../chibi/engine';
import type { Acao } from '../chibi/poses';

const LUGARES: [keyof Look, string][] = [
  ['cabeca', 'Na cabeça'],
  ['rosto', 'No rosto'],
  ['pescoco', 'No pescoço'],
  ['cabelo', 'Cor do cabelo'],
  ['roupa', 'Blusa'],
  ['baixo', 'Saia ou calça'],
  ['fundo', 'Fundo'],
  ['moldura', 'Moldura da foto'],
];

export function Chibizinho() {
  const me = useMe().data!;
  const d = useChibi();
  const boneco = useBoneco(me.user.id);
  const [q, setQ] = useSearchParams();
  const aba = (q.get('aba') ?? 'vestir') as 'vestir' | 'loja' | 'mes';
  const [ajustes, setAjustes] = useState(false);
  const [provando, setProvando] = useState<ItemLoja | null>(null);
  const [acao, setAcao] = useState<{ acao: Acao; vez: number }>({ acao: 'aceno', vez: 0 });
  const palco = useRef<HTMLDivElement>(null);
  if (!d) return null;
  const reage = (a: Acao) => setAcao({ acao: a, vez: Date.now() });
  const look = { ...(d.looks[me.user.id] ?? {}), ...(provando && { [provando.lugar]: provando.id }) } as Look;
  const provar = (i: ItemLoja) => {
    setProvando(provando?.id === i.id ? null : i);
    palco.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    if (provando?.id !== i.id) reage('oi');
  };

  return (
    <>
      <Cabecalho
        titulo="Meu chibizinho"
        sub={<Link to="/perfil">Voltar ao perfil</Link>}
        acao={
          <button className="botao texto" onClick={() => setAjustes(true)}>
            ⚙️ Ajustes
          </button>
        }
      />
      {!d.pacote ? (
        <Enviar />
      ) : (
        <div ref={palco} className="provador" style={{ background: FUNDOS[look.fundo ?? ''] ?? undefined }}>
          {boneco && (
            <button type="button" className="palquinho-pessoa" onClick={() => reage((['oi', 'festa', 'anotar', 'aceno'] as Acao[])[Math.floor(Math.random() * 4)])} aria-label="Brincar com o chibizinho">
              <Boneco char={boneco.char} look={look} largura={236} acao={acao.acao} vez={acao.vez} rotulo="Seu chibizinho" />
            </button>
          )}
          <span className="carteira" aria-label={`Você tem ${d.moedas} moedinhas`}>
            <Moeda tam={20} /> <b>{d.moedas}</b>
          </span>
          {look.moldura && (
            <span className="provador-foto">
              <Avatar person={me.user} size={58} />
            </span>
          )}
        </div>
      )}
      {provando && <Comprar item={provando} d={d} onFim={(ok) => {
        setProvando(null);
        if (ok) reage('festa');
      }} />}
      <div className="chibi-abas"><Escolha label="O que ver" value={aba} onChange={(v) => { setProvando(null); setQ(v === 'vestir' ? {} : { aba: v }, { replace: true }); }} options={[['vestir', 'Vestir'], ['loja', 'Lojinha'], ['mes', 'Nosso mês']]} /></div>
      {aba === 'vestir' && <Vestir d={d} meu={d.looks[me.user.id] ?? {}} onTroca={() => reage('oi')} irLoja={() => setQ({ aba: 'loja' }, { replace: true })} />}
      {aba === 'loja' && <Loja d={d} provando={provando} onProvar={provar} />}
      {aba === 'mes' && <NossoMes d={d} />}
      {ajustes && <Ajustes d={d} onClose={() => setAjustes(false)} />}
    </>
  );
}

function Enviar() {
  const qc = useQueryClient();
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  return (
    <section className="cartao" style={{ textAlign: 'center' }}>
      <div style={{ fontSize: 44 }} aria-hidden>
        🧸
      </div>
      <h2 style={{ margin: '4px 0 6px' }}>Falta trazer os chibizinhos</h2>
      <p style={{ marginTop: 0 }}>
        Escolha o arquivo <b>chibizinhos.json</b>. É uma vez só, e vale para os dois celulares. Os desenhos ficam guardados só aqui dentro.
      </p>
      {erro && <div className="alerta erro">{erro}</div>}
      <label className="botao">
        {ocupado ? 'Enviando...' : 'Escolher o arquivo'}
        <input
          type="file"
          accept=".json,application/json"
          className="sr-only"
          disabled={ocupado}
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            setOcupado(true);
            setErro(null);
            try {
              await enviarPacote(f);
              await qc.invalidateQueries({ queryKey: ['chibi'] });
              toast('Chibizinhos prontos!');
            } catch (err) {
              setErro(err instanceof Error ? err.message : 'Não deu certo. Tente de novo.');
            } finally {
              setOcupado(false);
            }
          }}
        />
      </label>
    </section>
  );
}

function Amostra({ item, cor }: { item: ItemLoja; cor: string }) {
  if (item.lugar === 'fundo') return <span className="amostra" style={{ background: FUNDOS[item.id] }} />;
  if (item.lugar === 'moldura')
    return (
      <span className="amostra vazia">
        <Moldura look={{ moldura: item.id }} cor={cor} tamanho={54} />
      </span>
    );
  const p = acessorio(item.id);
  if (p?.cor) {
    const fundo = p.estampa === 'noel'
      ? `linear-gradient(180deg, ${p.cor} 0 46%, #221a24 46% 62%, ${p.cor} 62% 80%, #fff 80%)`
      : p.cor2
      ? `linear-gradient(180deg, ${p.cor}, ${p.cor2})`
      : p.estampa === 'listras'
        ? `repeating-linear-gradient(180deg, ${p.cor} 0 7px, #fff 7px 13px)`
        : p.cor;
    return (
      <span className="amostra vazia">
        <span className="bolinha-cor" style={{ background: fundo }}>
          {p.estampa === 'coracoes' && '🤍'}
        </span>
      </span>
    );
  }
  return <span className="amostra vazia">{p && <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(p.svg)}`} alt="" />}</span>;
}

function Vestir({ d, meu, onTroca, irLoja }: { d: ChibiDados; meu: Look; onTroca: () => void; irLoja: () => void }) {
  const me = useMe().data!;
  const qc = useQueryClient();
  const meus = d.loja.filter((i) => d.meus.includes(i.id));
  async function usar(lugar: keyof Look, id: string | undefined) {
    const look = { ...meu, [lugar]: id };
    if (!id) delete look[lugar];
    // Muda na hora; se o servidor recusar, volta como estava.
    qc.setQueryData<ChibiDados>(['chibi'], (x) => x && { ...x, looks: { ...x.looks, [me.user.id]: look } });
    onTroca();
    try {
      await put('/api/chibi/look', { look });
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'Não deu certo.');
      qc.invalidateQueries({ queryKey: ['chibi'] });
    }
  }
  if (!meus.length)
    return (
      <section className="cartao" style={{ textAlign: 'center' }}>
        <p style={{ marginTop: 0 }}>O guarda-roupa ainda está vazio. Cada tarefa da casa feita rende moedinhas para gastar na lojinha.</p>
        <button className="botao secundario" onClick={irLoja}>
          Ver a lojinha
        </button>
      </section>
    );
  return (
    <>
      {LUGARES.map(([lugar, nome]) => {
        const itens = meus.filter((i) => i.lugar === lugar);
        if (!itens.length) return null;
        return (
          <section key={lugar} className="prateleira" aria-label={nome}>
            <h2>{nome}</h2>
            <div className="vitrine">
              <button type="button" className="vitrine-item" aria-pressed={!meu[lugar]} onClick={() => usar(lugar, undefined)}>
                <span className="amostra vazia" style={{ fontSize: 26 }} aria-hidden>
                  🚫
                </span>
                <span className="item-nome">{lugar === 'cabelo' || lugar === 'roupa' || lugar === 'baixo' ? 'Original' : 'Nada'}</span>
              </button>
              {itens.map((i) => (
                <button key={i.id} type="button" className="vitrine-item" aria-pressed={meu[lugar] === i.id} onClick={() => usar(lugar, i.id)}>
                  <Amostra item={i} cor={me.user.color} />
                  <span className="item-nome">{i.nome}</span>
                </button>
              ))}
            </div>
          </section>
        );
      })}
    </>
  );
}

function Loja({ d, provando, onProvar }: { d: ChibiDados; provando: ItemLoja | null; onProvar: (i: ItemLoja) => void }) {
  const me = useMe().data!;
  const lista = d.loja.filter((i) => !d.meus.includes(i.id));
  if (!lista.length) return <p className="cartao">Você já tem tudo da lojinha. Que coleção!</p>;
  return (
    <>
      <p className="quando" style={{ margin: '0 2px 10px' }}>
        Toque para provar antes de comprar.
      </p>
      {LUGARES.map(([lugar, nome]) => {
        const itens = lista.filter((i) => i.lugar === lugar);
        if (!itens.length) return null;
        return (
          <section key={lugar} className="prateleira" aria-label={nome}>
            <h2>{nome}</h2>
            <div className="vitrine">
              {itens.map((i) => (
                <button key={i.id} type="button" className={`vitrine-item ${i.raro ? 'raro' : ''}`} aria-pressed={provando?.id === i.id} onClick={() => onProvar(i)}>
                  {i.raro && <span className="selo">raro</span>}
                  <Amostra item={i} cor={me.user.color} />
                  <span className="item-nome">{i.nome}</span>
                  <span className="item-preco">
                    <Moeda tam={14} /> {i.preco}
                  </span>
                </button>
              ))}
            </div>
          </section>
        );
      })}
    </>
  );
}

function Comprar({ item, d, onFim }: { item: ItemLoja; d: ChibiDados; onFim: (comprou: boolean) => void }) {
  const me = useMe().data!;
  const qc = useQueryClient();
  const [ocupado, setOcupado] = useState(false);
  const faltam = item.preco - d.moedas;
  async function comprar() {
    setOcupado(true);
    try {
      await post('/api/chibi/comprar', { item: item.id });
      await put('/api/chibi/look', { look: { ...(d.looks[me.user.id] ?? {}), [item.lugar]: item.id } });
      await qc.invalidateQueries({ queryKey: ['chibi'] });
      toast(`${item.nome}: agora é seu!`);
      onFim(true);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'Não deu certo.');
      setOcupado(false);
    }
  }
  return (
    <div className="cartao comprar" role="group" aria-label={`Provando ${item.nome}`}>
      <div>
        <b>{item.nome}</b>
        <div className="quando">{faltam > 0 ? `Faltam ${faltam} moedinhas. Logo, logo!` : 'Ficou bom em você?'}</div>
      </div>
      {faltam <= 0 && (
        <button className="botao" disabled={ocupado} onClick={comprar}>
          <Moeda /> Comprar por {item.preco}
        </button>
      )}
      <button className="botao texto" onClick={() => onFim(false)}>
        Tirar
      </button>
    </div>
  );
}

function NossoMes({ d }: { d: ChibiDados }) {
  const me = useMe().data!;
  const gente = [me.user, ...(me.partner ? [me.partner] : [])];
  const soma = (f: Record<string, number>) => gente.reduce((s, p) => s + (f[p.id] ?? 0), 0);
  const total = soma(d.mes.feitos);
  return (
    <>
      <section className="cartao" aria-labelledby="t-mes" style={{ textAlign: 'center' }}>
        <h2 id="t-mes" style={{ marginTop: 0 }}>
          {nomeMes(d.mes.mes)}
        </h2>
        {total === 0 ? (
          <p>O mês está começando. A primeira tarefa feita aparece aqui.</p>
        ) : (
          <>
            <div className="feitos">
              {gente.map((p) => (
                <div key={p.id}>
                  <Avatar person={p} size={72} />
                  <b>{d.mes.feitos[p.id] ?? 0}</b>
                  <span className="quando">{p.displayName}</span>
                </div>
              ))}
            </div>
            <p style={{ marginBottom: 0 }}>
              {me.partner ? 'Vocês cuidaram de' : 'Você cuidou de'} <b>{total === 1 ? '1 coisa' : `${total} coisas`}</b> neste mês. 💜
            </p>
          </>
        )}
        <p className="quando" style={{ marginBottom: 0 }}>
          Conta tarefas da casa, compromissos e compras. Começa do zero todo mês, e as moedinhas ficam para sempre.
        </p>
      </section>
      {d.historico.length > 0 && (
        <section className="cartao">
          <h2 style={{ marginTop: 0 }}>Meses anteriores</h2>
          <ul className="lista">
            {d.historico.map((h) => (
              <li key={h.mes}>
                <span style={{ flex: 1 }}>
                  {nomeMes(h.mes)}
                  <br />
                  <small className="quando">{gente.map((p) => `${p.displayName} ${h.feitos[p.id] ?? 0}`).join(' · ')}</small>
                </span>
                <b>{soma(h.feitos)}</b>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function Ajustes({ d, onClose }: { d: ChibiDados; onClose: () => void }) {
  const me = useMe().data!;
  const qc = useQueryClient();
  const [v, setV] = useState(d.valores);
  const [erro, setErro] = useState<string | null>(null);
  const atualiza = () => qc.invalidateQueries({ queryKey: ['chibi'] });
  useEffect(() => setV(d.valores), [d.valores]);
  const mudou = JSON.stringify(v) !== JSON.stringify(d.valores);
  const valido = Object.values(v).every((n) => Number.isInteger(n) && n >= 0 && n <= 100);
  const faz = async (f: () => Promise<unknown>, ok: string) => {
    setErro(null);
    try {
      await f();
      await atualiza();
      toast(ok);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não deu certo.');
    }
  };
  return (
    <Folha titulo="Ajustes dos chibizinhos" onClose={onClose}>
      {erro && <div className="alerta erro">{erro}</div>}
      <Interruptor checked={d.animar} onChange={(animar) => faz(() => put('/api/chibi/ajustes', { animar }), animar ? 'Animações ligadas' : 'Animações desligadas')}>
        Animações ligadas para mim
      </Interruptor>
      <h3 style={{ marginBottom: 8 }}>Quanto cada coisa rende</h3>
      <div className="rende">
        {(
          [
            ['diaria', 'Tarefa de todo dia'],
            ['semanal', 'Tarefa da semana'],
            ['compromisso', 'Compromisso ou compra'],
          ] as const
        ).map(([k, nome]) => (
          <div key={k} className="rende-linha">
            <label htmlFor={`v-${k}`}>{nome}</label>
            <input id={`v-${k}`} type="text" inputMode="numeric" value={Number.isNaN(v[k]) ? '' : v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value === '' ? NaN : Number(e.target.value.replace(/\D/g, '').slice(0, 3)) })} />
            <Moeda tam={20} />
          </div>
        ))}
      </div>
      <p className="quando">De 0 a 100, e vale para os dois. O que já foi ganho não muda.</p>
      <button className="botao" disabled={!mudou || !valido} onClick={() => faz(() => put('/api/chibi/ajustes', { valores: v }), 'Valores salvos!')}>
        Salvar valores
      </button>
      {d.pacote && me.partner && (
        <button className="botao secundario" style={{ marginTop: 10 }} onClick={() => faz(() => post('/api/chibi/trocar'), 'Trocados!')}>
          Os desenhos estão trocados
        </button>
      )}
      {d.pacote && (
        <label className="botao texto" style={{ width: '100%' }}>
          Trocar o arquivo dos desenhos
          <input type="file" accept=".json,application/json" className="sr-only" onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void faz(() => enviarPacote(f), 'Desenhos atualizados!');
          }} />
        </label>
      )}
    </Folha>
  );
}
