import { corNome } from '../theme';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { del, get, patch, post } from '../api';
import { useMe } from '../hooks';
import { Loading } from '../components/Layout';
import { Barra, brl, Cabecalho, Campo, Dono, Erro, Escolha, Folha, MoneyInput, nomeMes, pessoa, QuemVe, useAcao, Vazio } from '../ui';

interface Goal {
  id: string;
  name: string;
  emoji: string;
  ownerId: string;
  shared: boolean;
  targetCents: number;
  squares: number;
  mode: 'igual' | 'crescente';
  deadline: string | null;
  archived: boolean;
  version: number;
  values: number[];
  marks: { index: number; by: string; at: string }[];
  savedCents: number;
  percent: number;
  comments?: { id: string; userId: string | null; actorKind: string; text: string; createdAt: string }[];
}
const KEYS = [['goals'], ['goal']];
const EMOJIS = ['🪙', '✈️', '🏠', '🚗', '💍', '🎓', '🛟', '🎁', '🐶', '💻'];

const curto = (c: number) => (c % 100 === 0 ? `R$${(c / 100).toLocaleString('pt-BR')}` : brl(c).replace(/\s/g, ''));

export function Goals() {
  const me = useMe().data!;
  const q = useQuery({ queryKey: ['goals'], queryFn: () => get<{ items: Goal[] }>('/api/goals') });
  const [nova, setNova] = useState(false);
  const ativas = q.data?.items.filter((g) => !g.archived) ?? [];
  const arquivadas = q.data?.items.filter((g) => g.archived) ?? [];
  return (
    <>
      <Cabecalho
        titulo="Metas"
        sub="Cada quadradinho marcado é um valor guardado"
        acao={
          <button type="button" className="botao pequeno" onClick={() => setNova(true)}>
            + Nova meta
          </button>
        }
      />
      {q.isLoading && <Loading />}
      {q.data && ativas.length === 0 && (
        <Vazio icone="🪙">
          Nenhuma meta ainda. Escolha o valor e em quantos quadradinhos dividir. A cada depósito, marque um quadradinho.
        </Vazio>
      )}
      {ativas.map((g) => (
        <Link key={g.id} to={`/metas/${g.id}`} className="cartao meta-cartao" style={{ textDecoration: 'none' }}>
          <div className="linha">
            <span className="moeda-grande" aria-hidden>
              {g.emoji}
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <b>{g.name}</b>
              <div className="dica-suave" style={{ margin: 0 }}>
                {brl(g.savedCents)} de {brl(g.targetCents)}
                {g.deadline && ` · até ${nomeMes(g.deadline)}`}
              </div>
            </div>
            <b style={{ color: 'var(--roxo-700)' }}>{g.percent}%</b>
          </div>
          <Barra pct={g.percent} />
          <div className="dica-suave" style={{ marginTop: 6, marginBottom: 0, display: 'flex', justifyContent: 'space-between' }}>
            <span>
              {g.marks.length} de {g.squares} quadradinhos
            </span>
            <Dono me={me} id={g.ownerId} shared={g.shared} />
          </div>
        </Link>
      ))}
      {arquivadas.length > 0 && (
        <details className="cartao suave">
          <summary>Metas arquivadas ({arquivadas.length})</summary>
          <ul className="lista">
            {arquivadas.map((g) => (
              <li key={g.id}>
                <Link to={`/metas/${g.id}`}>
                  {g.emoji} {g.name} · {g.percent}%
                </Link>
              </li>
            ))}
          </ul>
        </details>
      )}
      {nova && <FormMeta g={null} onClose={() => setNova(false)} />}
    </>
  );
}

export function GoalDetail() {
  const me = useMe().data!;
  const { id } = useParams();
  const nav = useNavigate();
  const q = useQuery({ queryKey: ['goal', id], queryFn: () => get<Goal>(`/api/goals/${id}`) });
  const { busy, erro, run } = useAcao();
  const [editar, setEditar] = useState(false);
  const [comentario, setComentario] = useState('');
  const g = q.data;
  if (q.isLoading) return <Loading />;
  if (!g) return <Vazio icone="🔎">Meta não encontrada.</Vazio>;
  const marcados = new Map(g.marks.map((m) => [m.index, m]));

  function alternar(i: number) {
    if (g!.archived) return;
    const m = marcados.get(i);
    if (m) {
      if (!confirm(`Desmarcar o quadradinho de ${brl(g!.values[i])}?`)) return;
      run(() => del(`/api/goals/${g!.id}/marks/${i}`), { keys: KEYS });
    } else {
      run(() => post(`/api/goals/${g!.id}/marks`, { index: i }), { ok: `${brl(g!.values[i])} guardado.`, keys: KEYS });
    }
  }

  return (
    <>
      <p>
        <Link to="/metas" className="botao-link" style={{ width: 'auto', display: 'inline-block', padding: 0 }}>
          ‹ Metas
        </Link>
      </p>
      <section className="cartao">
        <div className="titulo-cartao">
          <h1 style={{ margin: 0, color: 'var(--roxo-700)' }}>
            {g.emoji} {g.name}
          </h1>
          <Dono me={me} id={g.ownerId} shared={g.shared} />
        </div>
        <div className="detalhe-valor" style={{ marginBottom: 4 }}>
          {brl(g.savedCents)}
        </div>
        <p className="dica-suave" style={{ marginTop: 0 }}>
          de {brl(g.targetCents)} · faltam {brl(Math.max(0, g.targetCents - g.savedCents))}
          {g.deadline && ` · prazo ${nomeMes(g.deadline)}`}
        </p>
        <Barra pct={g.percent} />
        {g.archived && <div className="alerta info" style={{ marginTop: 10 }}>Meta arquivada.</div>}
        <p className="dica-suave" style={{ marginBottom: 0 }}>
          Toque num quadradinho quando guardar aquele valor. {me.partner && 'A cor mostra quem marcou.'}
        </p>
        <div className="quadradinhos">
          {g.values.map((v, i) => {
            const m = marcados.get(i);
            const quem = m ? pessoa(me, m.by) : null;
            return (
              <button
                key={i}
                type="button"
                className={`quadradinho ${m ? 'marcado' : ''}`}
                style={m ? { background: quem?.color ?? 'var(--roxo-600)' } : undefined}
                aria-pressed={!!m}
                aria-label={`${brl(v)}${m ? `, marcado${quem && me.partner ? ` por ${quem.displayName}` : ''}` : ''}`}
                disabled={busy}
                onClick={() => alternar(i)}
              >
                {m && <span className="moeda" aria-hidden>🪙</span>}
                {curto(v)}
              </button>
            );
          })}
        </div>
        <Erro msg={erro} />
      </section>

      <section className="cartao">
        <h2>Comentários</h2>
        {g.comments?.length === 0 && <p className="dica-suave">Nenhum comentário.</p>}
        <ul className="comentarios">
          {g.comments?.map((c) => {
            const p = pessoa(me, c.userId);
            return (
              <li key={c.id}>
                <b style={{ color: corNome(p?.color) }}>{c.actorKind === 'assistant' ? 'Assistente' : (p?.displayName ?? 'Alguém')}</b>: {c.text}
                {c.userId === me.user.id && c.actorKind !== 'assistant' && (
                  <button type="button" className="botao-link" style={{ marginLeft: 8 }} onClick={() => confirm('Apagar comentário?') && run(() => del(`/api/goals/${g.id}/comments/${c.id}`), { keys: KEYS })}>
                    apagar
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!comentario.trim()) return;
            if (await run(() => post(`/api/goals/${g.id}/comments`, { text: comentario }), { keys: KEYS })) setComentario('');
          }}
        >
          <div className="campo">
            <label htmlFor="com" className="sr-only">
              Comentário
            </label>
            <input id="com" type="text" maxLength={500} placeholder="Escreva um comentário" value={comentario} onChange={(e) => setComentario(e.target.value)} />
          </div>
          <button type="submit" className="botao secundario" disabled={busy || !comentario.trim()}>
            Comentar
          </button>
        </form>
      </section>

      <div className="linha-botoes">
        <button type="button" className="botao secundario" onClick={() => setEditar(true)}>
          Editar meta
        </button>
        {g.archived ? (
          <button type="button" className="botao secundario" disabled={busy} onClick={() => run(() => post(`/api/goals/${g.id}/restore`), { ok: 'Meta restaurada.', keys: KEYS })}>
            Restaurar
          </button>
        ) : (
          <button
            type="button"
            className="botao perigo"
            disabled={busy}
            onClick={async () => {
              if (!confirm(`Arquivar a meta "${g.name}"? O histórico continua guardado.`)) return;
              if (await run(() => del(`/api/goals/${g.id}`), { ok: 'Meta arquivada.', keys: KEYS })) nav('/metas');
            }}
          >
            Arquivar
          </button>
        )}
      </div>
      {editar && <FormMeta g={g} onClose={() => setEditar(false)} />}
    </>
  );
}

function FormMeta({ g, onClose }: { g: Goal | null; onClose: () => void }) {
  const me = useMe().data!;
  const nav = useNavigate();
  const { busy, erro, setErro, run } = useAcao();
  const [nome, setNome] = useState(g?.name ?? '');
  const [emoji, setEmoji] = useState(g?.emoji ?? '🪙');
  const [valor, setValor] = useState<number | null>(g?.targetCents ?? null);
  const [qtd, setQtd] = useState(String(g?.squares ?? 50));
  const [modo, setModo] = useState<'igual' | 'crescente'>(g?.mode ?? 'igual');
  const [prazo, setPrazo] = useState(g?.deadline ?? '');
  const [shared, setShared] = useState(g?.shared ?? true);
  const n = Number(qtd);
  const previa = valor && n >= 2 && n <= 400 ? (modo === 'igual' ? `Cada quadradinho: ${brl(Math.floor(valor / n))}` : `De ${brl(Math.floor((valor * 1) / ((n * (n + 1)) / 2)))} até ${brl(Math.floor((valor * n) / ((n * (n + 1)) / 2)))}`) : null;

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (!nome.trim()) return setErro('Dê um nome para a meta.');
    if (!valor || valor < 100) return setErro('Informe o valor da meta.');
    if (!n || n < 2 || n > 400) return setErro('De 2 a 400 quadradinhos.');
    const body = { name: nome, emoji, targetCents: valor, squares: n, mode: modo, deadline: prazo || null, shared };
    if (g) {
      if (await run(() => patch(`/api/goals/${g.id}`, { ...body, version: g.version }), { ok: 'Meta atualizada.', keys: KEYS })) onClose();
    } else {
      const r = await run(() => post<{ id: string }>('/api/goals', body), { ok: 'Meta criada.', keys: KEYS });
      if (r) nav(`/metas/${r.id}`);
    }
  }

  return (
    <Folha titulo={g ? 'Editar meta' : 'Nova meta'} onClose={onClose}>
      <form onSubmit={salvar} noValidate>
        <Campo id="nome" label="Nome da meta">
          <input id="nome" type="text" maxLength={60} value={nome} placeholder="Ex.: Viagem, Reserva de emergência" onChange={(e) => setNome(e.target.value)} />
        </Campo>
        <div className="campo">
          <span className="rotulo">Ícone</span>
          <Escolha label="Ícone" value={emoji} onChange={setEmoji} options={EMOJIS.map((e) => [e, e])} />
        </div>
        <div className="grade-2">
          <Campo id="valor" label="Valor da meta">
            <MoneyInput id="valor" value={valor} onChange={setValor} />
          </Campo>
          <Campo id="qtd" label="Nº de quadradinhos">
            <input id="qtd" type="number" inputMode="numeric" min={2} max={400} value={qtd} onChange={(e) => setQtd(e.target.value)} />
          </Campo>
        </div>
        <div className="campo">
          <span className="rotulo">Valores dos quadradinhos</span>
          <Escolha
            label="Valores dos quadradinhos"
            value={modo}
            onChange={setModo}
            options={[
              ['igual', 'Todos iguais'],
              ['crescente', 'Crescentes (1x, 2x, 3x...)'],
            ]}
          />
          {previa && <span className="dica">{previa}</span>}
        </div>
        <Campo id="prazo" label="Prazo (opcional)">
          <input id="prazo" type="month" value={prazo} onChange={(e) => setPrazo(e.target.value)} />
        </Campo>
        <QuemVe me={me} shared={shared} onChange={setShared} disabled={!!g && g.ownerId !== me.user.id} />
        <Erro msg={erro} />
        <button type="submit" className="botao" disabled={busy}>
          {busy ? 'Salvando...' : g ? 'Salvar' : 'Criar meta'}
        </button>
      </form>
    </Folha>
  );
}
