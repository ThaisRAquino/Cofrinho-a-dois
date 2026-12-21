import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { del, get, patch, post, put, type MeResponse } from '../api';
import { useMe } from '../hooks';
import { Avatar } from '../components/Avatar';
import { Loading, toast } from '../components/Layout';
import { currentSubscription, enablePush, pushSupported } from '../push';
import { Barra, Cabecalho, Campo, diaMes, Erro, Escolha, Folha, hojeSP, Interruptor, pessoa, TZ, useAcao, Vazio } from '../ui';

interface Feito {
  by: string;
  at: string;
}
interface Tarefa {
  id: string;
  title: string;
  emoji: string;
  kind: 'diaria' | 'semanal';
  weekdays: number[];
  assigneeId: string | null;
  paused: boolean;
  version: number;
  last: (Feito & { date: string }) | null;
}
interface ItemDia {
  choreId: string;
  title: string;
  emoji: string;
  kind: 'diaria' | 'semanal';
  assigneeId: string | null;
  deleted: boolean;
  done: Feito | null;
}
interface Dia {
  date: string;
  items: ItemDia[];
}

const KEYS = [['chores'], ['activity']];
const DIAS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const SEG_A_DOM = [1, 2, 3, 4, 5, 6, 0];
const EMOJIS = ['🧹', '🍽️', '🧺', '🛏️', '🗑️', '🐶', '🪴', '🍳', '🛁', '👕', '🛒', '🔧'];
const SUGESTOES: { title: string; emoji: string; kind: 'diaria' | 'semanal'; day?: number }[] = [
  { title: 'Lavar a louça', emoji: '🍽️', kind: 'diaria' },
  { title: 'Passear com o cachorro', emoji: '🐶', kind: 'diaria' },
  { title: 'Arrumar a cama', emoji: '🛏️', kind: 'diaria' },
  { title: 'Tirar o lixo', emoji: '🗑️', kind: 'diaria' },
  { title: 'Limpar a casa', emoji: '🧹', kind: 'semanal', day: 1 },
  { title: 'Lavar roupas', emoji: '🧺', kind: 'semanal', day: 2 },
  { title: 'Regar as plantas', emoji: '🪴', kind: 'semanal', day: 3 },
];

const somaDias = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const diaSemana = (d: string) => new Date(d + 'T00:00:00Z').getUTCDay();
/** Segunda-feira da semana. */
const segundaDe = (d: string) => somaDias(d, -((diaSemana(d) + 6) % 7));

function hora(iso: string) {
  const [h, m] = new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso)).split(':');
  return `${Number(h)}h${m === '00' ? '' : m}`;
}
const diaDe = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
/** "às 21h05", ou "em 23/12 às 21h05" quando foi ticada em outro dia. */
const quandoFez = (f: Feito, date: string) => `${diaDe(f.at) === date ? '' : `em ${diaMes(diaDe(f.at))} `}às ${hora(f.at)}`;

const nome = (me: MeResponse, id: string) => (id === me.user.id ? 'você' : (pessoa(me, id)?.displayName ?? 'alguém'));

/** O dia vira sozinho se o app ficar aberto de um dia para o outro. */
export function useHoje() {
  const [hoje, setHoje] = useState(hojeSP());
  useEffect(() => {
    const ver = () => setHoje(hojeSP());
    const t = window.setInterval(ver, 60_000);
    document.addEventListener('visibilitychange', ver);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', ver);
    };
  }, []);
  return hoje;
}

function useSemana(segunda: string) {
  const domingo = somaDias(segunda, 6);
  return useQuery({ queryKey: ['chores', 'days', segunda], queryFn: () => get<{ days: Dia[] }>(`/api/chores/days?from=${segunda}&to=${domingo}`) });
}
const useTarefas = () => useQuery({ queryKey: ['chores', 'list'], queryFn: () => get<{ items: Tarefa[] }>('/api/chores') });

/** Primeiro as minhas, depois as dos dois, depois as do outro. */
const ordena = (me: MeResponse, items: ItemDia[]) => {
  const peso = (i: ItemDia) => (i.assigneeId === me.user.id ? 0 : i.assigneeId ? 2 : 1);
  return [...items].sort((a, b) => peso(a) - peso(b));
};

/* ---------- Página ---------- */

export function Chores() {
  const hoje = useHoje();
  const [aba, setAba] = useState<'hoje' | 'semana' | 'tarefas'>('hoje');
  const [form, setForm] = useState<Tarefa | 'novo' | null>(null);
  const lista = useTarefas();
  const vazio = lista.data?.items.length === 0;
  return (
    <>
      <Cabecalho
        titulo="Afazeres da casa"
        sub="Quem faz o quê, todo dia e na semana"
        acao={
          <button type="button" className="botao pequeno" onClick={() => setForm('novo')}>
            + Nova
          </button>
        }
      />
      <div className="abas" role="tablist">
        {(
          [
            ['hoje', 'Hoje'],
            ['semana', 'Semana'],
            ['tarefas', 'Tarefas'],
          ] as const
        ).map(([k, t]) => (
          <button key={k} type="button" role="tab" aria-selected={aba === k} onClick={() => setAba(k)}>
            {t}
          </button>
        ))}
      </div>
      {!vazio && aba !== 'semana' && <Avisos />}
      {lista.isLoading && <Loading />}
      {vazio && aba !== 'semana' && (
        <Vazio icone="🧹">
          Nenhuma tarefa ainda. Comece pelas de todo dia, como lavar a louça, e depois escolha o dia das da semana.
          <br />
          <button type="button" className="botao secundario" style={{ marginTop: 12 }} onClick={() => setForm('novo')}>
            Criar a primeira tarefa
          </button>
        </Vazio>
      )}
      {aba === 'hoje' && !vazio && <Hoje hoje={hoje} tarefas={lista.data?.items ?? []} />}
      {aba === 'semana' && <Semana hoje={hoje} tarefas={lista.data?.items ?? []} />}
      {aba === 'tarefas' && lista.data && <Lista tarefas={lista.data.items} onEditar={setForm} />}
      {form && <FormTarefa t={form === 'novo' ? null : form} onClose={() => setForm(null)} />}
    </>
  );
}

/* ---------- Hoje ---------- */

function Hoje({ hoje, tarefas }: { hoje: string; tarefas: Tarefa[] }) {
  const me = useMe().data!;
  const q = useSemana(segundaDe(hoje));
  if (!q.data) return q.isError ? <Erro msg="Não consegui carregar. Confira sua internet." /> : <Loading />;
  const dia = q.data.days.find((d) => d.date === hoje);
  const itens = ordena(me, dia?.items ?? []);
  const faltam = itens.filter((i) => !i.done);
  const feitos = itens.filter((i) => i.done);
  // Da semana que ficaram para trás: ainda dá tempo até domingo.
  const antes = q.data.days.filter((d) => d.date < hoje).flatMap((d) => d.items.filter((i) => i.kind === 'semanal' && !i.done).map((i) => ({ i, date: d.date })));
  return (
    <>
      <section className="cartao">
        <div className="titulo-cartao">
          <h2>
            {DIAS[diaSemana(hoje)]}, {diaMes(hoje)}
          </h2>
          {itens.length > 0 && (
            <b>
              {feitos.length} de {itens.length}
            </b>
          )}
        </div>
        {itens.length > 0 && <Barra pct={(feitos.length / itens.length) * 100} />}
        {itens.length === 0 && <p style={{ margin: 0 }}>Nada para hoje. Aproveitem o descanso.</p>}
        {itens.length > 0 && faltam.length === 0 && <p style={{ margin: '10px 0 0' }}>Tudo feito por hoje! 🎉</p>}
        <ul className="afazeres">
          {faltam.map((i) => (
            <Linha key={i.choreId} i={i} date={hoje} hoje={hoje} tarefas={tarefas} />
          ))}
        </ul>
      </section>
      {antes.length > 0 && (
        <section className="cartao">
          <div className="titulo-cartao">
            <h2>Ainda dá tempo nesta semana</h2>
          </div>
          <ul className="afazeres">
            {antes.map(({ i, date }) => (
              <Linha key={i.choreId + date} i={i} date={date} hoje={hoje} tarefas={tarefas} mostrarDia />
            ))}
          </ul>
        </section>
      )}
      {feitos.length > 0 && (
        <section className="cartao">
          <div className="titulo-cartao">
            <h2>Feito hoje</h2>
          </div>
          <ul className="afazeres">
            {feitos.map((i) => (
              <Linha key={i.choreId} i={i} date={hoje} hoje={hoje} tarefas={tarefas} />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/* ---------- Semana ---------- */

function Semana({ hoje, tarefas }: { hoje: string; tarefas: Tarefa[] }) {
  const me = useMe().data!;
  const atual = segundaDe(hoje);
  const [salto, setSalto] = useState(0);
  const segunda = somaDias(atual, salto * 7);
  const q = useSemana(segunda);
  return (
    <>
      <div className="seletor-mes">
        <button type="button" aria-label="Semana anterior" onClick={() => setSalto(salto - 1)}>
          ‹
        </button>
        <span>
          {diaMes(segunda)} a {diaMes(somaDias(segunda, 6))}
          {salto !== 0 && (
            <button type="button" className="botao-link" onClick={() => setSalto(0)}>
              voltar para hoje
            </button>
          )}
        </span>
        <button type="button" aria-label="Próxima semana" onClick={() => setSalto(salto + 1)}>
          ›
        </button>
      </div>
      {q.isLoading && <Loading />}
      {q.isError && <Erro msg="Não consegui carregar. Confira sua internet." />}
      {q.data?.days.map((d) => {
        const itens = ordena(me, d.items);
        const daSemana = itens.filter((i) => i.kind === 'semanal');
        const diarias = itens.filter((i) => i.kind === 'diaria');
        const feitos = itens.filter((i) => i.done).length;
        const linha = (i: ItemDia) => <Linha key={i.choreId} i={i} date={d.date} hoje={hoje} tarefas={tarefas} />;
        return (
          <section key={d.date} className={`cartao dia-semana ${d.date === hoje ? 'hoje' : ''}`} aria-label={`${DIAS[diaSemana(d.date)]}, ${diaMes(d.date)}`}>
            <div className="titulo-cartao">
              <h2>
                {DIAS[diaSemana(d.date)]} <small>{diaMes(d.date)}</small> {d.date === hoje && <span className="etiqueta">hoje</span>}
              </h2>
              {itens.length > 0 && (d.date <= hoje || feitos > 0) && (
                <b>
                  {feitos} de {itens.length}
                </b>
              )}
            </div>
            {itens.length === 0 && <p className="nada">Sem tarefas</p>}
            {daSemana.length > 0 && <ul className="afazeres">{daSemana.map(linha)}</ul>}
            {diarias.length > 0 && (
              <details open={d.date === hoje}>
                <summary>
                  Todo dia ({d.date <= hoje ? `${diarias.filter((i) => i.done).length} de ${diarias.length}` : diarias.length}) <span aria-hidden>▾</span>
                </summary>
                <ul className="afazeres">{diarias.map(linha)}</ul>
              </details>
            )}
          </section>
        );
      })}
    </>
  );
}

/* ---------- Uma tarefa em um dia ---------- */

function Responsavel({ me, id }: { me: MeResponse; id: string | null }) {
  if (!me.partner) return null;
  const p = pessoa(me, id);
  return p ? (
    <Avatar person={p} size={34} />
  ) : (
    <span className="dupla">
      <Avatar person={me.user} size={34} />
      <Avatar person={me.partner} size={34} />
    </span>
  );
}

function Linha({ i, date, hoje, tarefas, mostrarDia }: { i: ItemDia; date: string; hoje: string; tarefas: Tarefa[]; mostrarDia?: boolean }) {
  const me = useMe().data!;
  const { busy, run } = useAcao();
  const url = `/api/chores/${i.choreId}/done/${date}`;
  const adiantar = date > hoje;
  const podeTicar = !i.deleted && (!adiantar || (i.kind === 'semanal' && date <= somaDias(hoje, 6)));
  const ultima = tarefas.find((t) => t.id === i.choreId)?.last;

  async function tocar() {
    if (i.done) {
      if (i.done.by !== me.user.id) return toast(`${pessoa(me, i.done.by)?.displayName ?? 'A outra pessoa'} marcou. Só quem marcou pode desfazer.`);
      if (confirm(`Desmarcar "${i.title}"?`)) await run(() => del(url), { ok: 'Desmarcada.', keys: KEYS });
      return;
    }
    const r = await run(() => post<{ already: boolean; done: Feito }>(url), { keys: KEYS });
    if (r) toast(r.already ? `Já estava feita por ${nome(me, r.done.by)}.` : 'Feito! 🎉');
  }

  const quem = i.assigneeId ? (i.assigneeId === me.user.id ? 'Você' : pessoa(me, i.assigneeId)?.displayName) : 'Vocês dois';
  const autor = i.done && pessoa(me, i.done.by);
  return (
    <li className={i.done ? 'feita' : ''}>
      <button
        type="button"
        className="tique"
        disabled={busy || (!i.done && !podeTicar) || (!!i.done && i.deleted)}
        aria-pressed={!!i.done}
        aria-label={i.done ? `${i.title}: feita` : `Marcar "${i.title}" como feita`}
        style={autor ? { background: autor.color, borderColor: autor.color } : undefined}
        onClick={tocar}
      >
        {i.done ? '✓' : ''}
      </button>
      <span className="meio">
        <span className="nome-tarefa">
          <span aria-hidden>{i.emoji}</span> {i.title}
        </span>
        <small>
          {i.done
            ? `Feito por ${nome(me, i.done.by)} ${quandoFez(i.done, date)}`
            : [
                mostrarDia && `era ${DIAS[diaSemana(date)].toLowerCase()}`,
                me.partner && quem,
                me.partner && !i.assigneeId && ultima && `última vez: ${nome(me, ultima.by)}`,
              ]
                .filter(Boolean)
                .join(' · ')}
        </small>
      </span>
      {i.done && autor ? <Avatar person={autor} size={34} /> : <Responsavel me={me} id={i.assigneeId} />}
    </li>
  );
}

/* ---------- Tarefas cadastradas ---------- */

function textoDias(t: Tarefa) {
  if (t.kind === 'diaria') return 'Todo dia';
  const d = SEG_A_DOM.filter((x) => t.weekdays.includes(x)).map((x) => DIAS[x].toLowerCase());
  const s = d.length === 1 ? d[0] : `${d.slice(0, -1).join(', ')} e ${d[d.length - 1]}`;
  return s.replace(/^./, (c) => c.toUpperCase());
}

function Lista({ tarefas, onEditar }: { tarefas: Tarefa[]; onEditar: (t: Tarefa) => void }) {
  const me = useMe().data!;
  const primeiroDia = (t: Tarefa) => Math.min(...t.weekdays.map((d) => SEG_A_DOM.indexOf(d)));
  const grupos: [string, Tarefa[]][] = [
    ['Todo dia', tarefas.filter((t) => !t.paused && t.kind === 'diaria')],
    ['Na semana', tarefas.filter((t) => !t.paused && t.kind === 'semanal').sort((a, b) => primeiroDia(a) - primeiroDia(b))],
    ['Pausadas', tarefas.filter((t) => t.paused)],
  ];
  return (
    <>
      {grupos.map(
        ([titulo, itens]) =>
          itens.length > 0 && (
            <section key={titulo}>
              <h2 className="grupo-titulo">{titulo}</h2>
              <ul className="itens">
                {itens.map((t) => (
                  <li key={t.id}>
                    <button type="button" className="item" onClick={() => onEditar(t)}>
                      <span className="ic" aria-hidden>
                        {t.emoji}
                      </span>
                      <span className="meio">
                        <b>{t.title}</b>
                        <small>
                          {textoDias(t)}
                          {me.partner && ` · ${t.assigneeId ? (t.assigneeId === me.user.id ? 'Você' : me.partner.displayName) : 'Vocês dois'}`}
                        </small>
                      </span>
                      <Responsavel me={me} id={t.assigneeId} />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ),
      )}
    </>
  );
}

function FormTarefa({ t, onClose }: { t: Tarefa | null; onClose: () => void }) {
  const me = useMe().data!;
  const { busy, erro, setErro, run } = useAcao();
  const [titulo, setTitulo] = useState(t?.title ?? '');
  const [emoji, setEmoji] = useState(t?.emoji ?? '🧹');
  const [tipo, setTipo] = useState<'diaria' | 'semanal'>(t?.kind ?? 'diaria');
  const [dias, setDias] = useState<number[]>(t?.kind === 'semanal' ? t.weekdays : []);
  const [quem, setQuem] = useState(t ? (t.assigneeId ?? 'nos') : me.partner ? 'nos' : me.user.id);

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (!titulo.trim()) return setErro('Escreva a tarefa.');
    if (tipo === 'semanal' && !dias.length) return setErro('Escolha pelo menos um dia da semana.');
    const body = { title: titulo, emoji, kind: tipo, weekdays: tipo === 'semanal' ? dias : [], assigneeId: quem === 'nos' ? null : quem };
    const ok = t
      ? await run(() => patch(`/api/chores/${t.id}`, { ...body, version: t.version }), { ok: 'Tarefa salva.', keys: KEYS })
      : await run(() => post('/api/chores', body), { ok: 'Tarefa criada.', keys: KEYS });
    if (ok) onClose();
  }

  return (
    <Folha titulo={t ? 'Editar tarefa' : 'Nova tarefa'} onClose={onClose}>
      <form onSubmit={salvar} noValidate>
        {!t && (
          <div className="campo">
            <span className="rotulo">Ideias para começar</span>
            <div className="escolha">
              {SUGESTOES.map((s) => (
                <button
                  key={s.title}
                  type="button"
                  className="escolha-opcao"
                  onClick={() => {
                    setTitulo(s.title);
                    setEmoji(s.emoji);
                    setTipo(s.kind);
                    setDias(s.day === undefined ? [] : [s.day]);
                  }}
                >
                  {s.emoji} {s.title}
                </button>
              ))}
            </div>
          </div>
        )}
        <Campo id="tarefa" label="Tarefa">
          <input id="tarefa" type="text" maxLength={60} value={titulo} placeholder="Ex.: Lavar a louça" onChange={(e) => setTitulo(e.target.value)} />
        </Campo>
        <div className="campo">
          <span className="rotulo">Ícone</span>
          <Escolha label="Ícone" value={emoji} onChange={setEmoji} options={(EMOJIS.includes(emoji) ? EMOJIS : [emoji, ...EMOJIS]).map((e) => [e, e])} />
        </div>
        <div className="campo">
          <span className="rotulo">Quando</span>
          <Escolha
            label="Quando"
            value={tipo}
            onChange={setTipo}
            options={[
              ['diaria', 'Todo dia'],
              ['semanal', 'Dia da semana'],
            ]}
          />
        </div>
        {tipo === 'semanal' && (
          <div className="campo">
            <span className="rotulo">Em qual dia</span>
            <div className="dias" role="group" aria-label="Dias da semana">
              {SEG_A_DOM.map((d) => (
                <button key={d} type="button" aria-label={DIAS[d]} aria-pressed={dias.includes(d)} onClick={() => setDias((x) => (x.includes(d) ? x.filter((y) => y !== d) : [...x, d]))}>
                  {DIAS[d].slice(0, 3)}
                </button>
              ))}
            </div>
            <span className="dica">Repete toda semana. Pode escolher mais de um dia.</span>
          </div>
        )}
        {me.partner && (
          <div className="campo">
            <span className="rotulo">Responsável</span>
            <Escolha
              label="Responsável"
              value={quem}
              onChange={setQuem}
              options={[
                [me.user.id, 'Eu'],
                [me.partner.id, me.partner.displayName],
                ['nos', '💜 Nós dois'],
              ]}
            />
            <span className="dica">{quem === 'nos' ? 'Para revezar: a tela mostra quem fez da última vez.' : 'Se a outra pessoa fizer, ela pode marcar também.'}</span>
          </div>
        )}
        <Erro msg={erro} />
        <button type="submit" className="botao" disabled={busy}>
          {busy ? 'Salvando...' : 'Salvar tarefa'}
        </button>
      </form>
      {t && (
        <>
          <Historico t={t} />
          <div className="linha-botoes">
            <button
              type="button"
              className="botao secundario"
              disabled={busy}
              onClick={async () => {
                if (await run(() => patch(`/api/chores/${t.id}`, { paused: !t.paused, version: t.version }), { ok: t.paused ? 'Tarefa de volta.' : 'Tarefa pausada.', keys: KEYS })) onClose();
              }}
            >
              {t.paused ? 'Retomar' : 'Pausar'}
            </button>
            <button
              type="button"
              className="botao perigo"
              disabled={busy}
              onClick={async () => {
                if (!confirm(`Apagar "${t.title}"? O que já foi feito continua guardado.`)) return;
                if (await run(() => del(`/api/chores/${t.id}`), { ok: 'Tarefa apagada.', keys: KEYS })) onClose();
              }}
            >
              Apagar
            </button>
          </div>
        </>
      )}
    </Folha>
  );
}

function Historico({ t }: { t: Tarefa }) {
  const me = useMe().data!;
  const q = useQuery({ queryKey: ['chores', 'history', t.id], queryFn: () => get<{ items: (Feito & { date: string })[] }>(`/api/chores/${t.id}/history`) });
  return (
    <section style={{ margin: '18px 0' }}>
      <h3 className="grupo-titulo" style={{ margin: '0 0 4px' }}>
        Quem fez
      </h3>
      {q.data?.items.length === 0 && <p className="nada">Ninguém marcou ainda.</p>}
      {q.data?.items.map((d) => (
        <div key={d.date} className="detalhe-linha">
          <span>
            {DIAS[diaSemana(d.date)]}, {diaMes(d.date)}
          </span>
          <b>
            {nome(me, d.by).replace(/^./, (c) => c.toUpperCase())} {quandoFez(d, d.date)}
          </b>
        </div>
      ))}
    </section>
  );
}

/* ---------- Avisos no celular ---------- */

const PADRAO = [9, 14, 20];
const HORAS = Array.from({ length: 15 }, (_, i) => i + 7);
const textoHoras = (h: number[]) => (h.length === 1 ? `${h[0]}h` : `${h.slice(0, -1).map((x) => `${x}h`).join(', ')} e ${h[h.length - 1]}h`);

/** Linha com os horários dos avisos; tocar abre a janela para mudar. */
function Avisos() {
  const q = useQuery({ queryKey: ['chores', 'notify'], queryFn: () => get<{ hours: number[] }>('/api/chores/notify') });
  const [aberto, setAberto] = useState(false);
  if (!q.data) return null;
  const { hours } = q.data;
  return (
    <>
      <button type="button" className="linha-avisos" onClick={() => setAberto(true)}>
        <span>{hours.length ? `🔔 Avisos às ${textoHoras(hours)}, até ficar tudo feito` : '🔕 Avisos das tarefas desligados'}</span>
        <u>mudar</u>
      </button>
      {aberto && <FolhaAvisos inicial={hours} onClose={() => setAberto(false)} />}
    </>
  );
}

function FolhaAvisos({ inicial, onClose }: { inicial: number[]; onClose: () => void }) {
  const { busy, erro, setErro, run } = useAcao();
  const [ligado, setLigado] = useState(inicial.length > 0);
  const [horas, setHoras] = useState(inicial.length ? inicial : PADRAO);
  const [aparelho, setAparelho] = useState<boolean | null>(null);
  useEffect(() => {
    if (pushSupported()) currentSubscription().then((s) => setAparelho(!!s && Notification.permission === 'granted'), () => {});
  }, []);
  const alterna = (h: number) => setHoras((x) => (x.includes(h) ? x.filter((y) => y !== h) : [...x, h].sort((a, b) => a - b)));

  async function salvar() {
    if (ligado && !horas.length) return setErro('Escolha pelo menos um horário.');
    if (horas.length > 6) return setErro('Escolha no máximo 6 horários.');
    if (await run(() => put('/api/chores/notify', { hours: ligado ? horas : [] }), { ok: ligado ? 'Horários salvos.' : 'Avisos desligados.', keys: [['chores', 'notify']] })) onClose();
  }
  async function ligarAparelho() {
    const r = await run(() => enablePush());
    if (r === 'ok') setAparelho(true);
    else if (r) setErro('A permissão foi negada. Libere as notificações deste site nas configurações do celular.');
  }

  return (
    <Folha titulo="Avisos das tarefas" onClose={onClose}>
      <p style={{ marginTop: 0 }}>Nos horários escolhidos chega um aviso só, com tudo o que ainda falta para você hoje. Marcou como feita, ela sai do próximo aviso.</p>
      {aparelho === false && (
        <div className="alerta info">
          As notificações estão desligadas neste aparelho.
          <button type="button" className="botao-link" disabled={busy} onClick={ligarAparelho}>
            Ligar agora
          </button>
        </div>
      )}
      <Interruptor checked={ligado} onChange={setLigado}>
        Avisar das minhas tarefas
      </Interruptor>
      {ligado && (
        <div className="campo">
          <span className="rotulo">Horários</span>
          <div className="dias horas" role="group" aria-label="Horários">
            {HORAS.map((h) => (
              <button key={h} type="button" aria-pressed={horas.includes(h)} onClick={() => alterna(h)}>
                {h}h
              </button>
            ))}
          </div>
          <span className="dica">Das 22h às 7h não chega nenhum aviso de tarefa. Esta escolha vale só para você.</span>
        </div>
      )}
      <Erro msg={erro} />
      <button type="button" className="botao" disabled={busy} onClick={salvar}>
        {busy ? 'Salvando...' : 'Salvar'}
      </button>
    </Folha>
  );
}

/* ---------- No Início ---------- */

export const useSemanaAtual = (hoje: string) => useSemana(segundaDe(hoje));

/** Feitos e total da semana, contando só até hoje. */
export function resumoSemana(days: Dia[] | undefined, hoje: string) {
  const itens = (days ?? []).filter((d) => d.date <= hoje).flatMap((d) => d.items);
  return { feitos: itens.filter((i) => i.done).length, total: itens.length };
}

/** A tarefa do dia já aparece no Início, com o tique. A da semana que cai hoje vem primeiro, em destaque. */
export function TarefasDeHoje() {
  const me = useMe().data!;
  const hoje = useHoje();
  const q = useSemanaAtual(hoje);
  const lista = useTarefas();
  if (!q.data || !lista.data) return null;
  const itens = ordena(me, q.data.days.find((d) => d.date === hoje)?.items ?? []);
  const feitos = itens.filter((i) => i.done).length;
  const faltam = itens.filter((i) => !i.done);
  const doDia = faltam.filter((i) => i.kind === 'semanal');
  const diarias = faltam.filter((i) => i.kind === 'diaria');
  const linha = (i: ItemDia) => <Linha key={i.choreId} i={i} date={hoje} hoje={hoje} tarefas={lista.data.items} />;
  const dia = DIAS[diaSemana(hoje)];
  return (
    <section className="cartao" aria-labelledby="t-tarefas">
      <div className="titulo-cartao">
        <h2 id="t-tarefas">🧹 Tarefas de hoje</h2>
        {itens.length > 0 && (
          <b>
            {feitos} de {itens.length}
          </b>
        )}
      </div>
      {itens.length > 0 && <Barra pct={(feitos / itens.length) * 100} />}
      {doDia.length > 0 && (
        <div className="do-dia">
          <b>📌 {dia} é dia de</b>
          <ul className="afazeres">{doDia.map(linha)}</ul>
        </div>
      )}
      {diarias.length > 0 && <ul className="afazeres">{diarias.map(linha)}</ul>}
      {itens.length > 0 && faltam.length === 0 && <p style={{ margin: '10px 0 0' }}>Tudo feito por hoje! Agora é descansar. 🎉</p>}
      {itens.length === 0 && (
        <p style={{ margin: 0 }}>
          {lista.data.items.length === 0 ? 'Que tal combinar quem faz o quê em casa? ' : 'Nada para hoje. Aproveitem o descanso. '}
          <Link to="/afazeres">{lista.data.items.length === 0 ? 'Criar tarefas' : 'Ver a semana'}</Link>
        </p>
      )}
      {itens.length > 0 && <Avisos />}
    </section>
  );
}
