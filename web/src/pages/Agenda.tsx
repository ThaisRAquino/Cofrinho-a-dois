import { useState, type CSSProperties, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { del, get, patch, post } from '../api';
import { useMe } from '../hooks';
import { Avatar } from '../components/Avatar';
import { Loading, toast } from '../components/Layout';
import { brl, Cabecalho, Campo, diaMes, Erro, Escolha, Folha, Interruptor, mesAtual, pessoa, SeletorMes, somaMes, useAcao } from '../ui';
import { Compras, FolhaValor, ListaItens, ResumoCompras, useCompras, type Compra } from './Compras';
import {
  DIAS,
  diaSemana,
  FormTarefa,
  Linha,
  ListaTarefas,
  nome,
  ordena,
  quandoFez,
  Responsavel,
  SEG_A_DOM,
  segundaDe,
  somaDias,
  TarefasDoDia,
  useHoje,
  useSemana,
  useTarefas,
  type Dia,
  type Feito,
  type ItemDia,
  type Tarefa,
} from './Chores';

type Repete = 'nao' | 'semana' | 'mes' | 'dias';
export interface Compromisso {
  id: string;
  date: string;
  title: string;
  startTime: string | null;
  endTime: string | null;
  forId: string | null;
  ownerId: string;
  private: boolean;
  category: string;
  place: string | null;
  notes: string | null;
  repeat: Repete;
  weekdays: number[];
  until: string | null;
  remind: number | null;
  done: Feito | null;
  version: number;
}

const KEYS = [['agenda'], ['activity']];
/** Ícone, nome e cor de cada categoria. */
const CATEGORIAS: Record<string, [string, string, string]> = {
  casa: ['🏠', 'Casa', '#a855f7'],
  compras: ['🛒', 'Compras', '#f59e0b'],
  saude: ['🩺', 'Saúde', '#ef4444'],
  pet: ['🐶', 'Cachorro', '#14b8a6'],
  trabalho: ['💼', 'Trabalho/estudos', '#3b82f6'],
  lazer: ['🎬', 'Lazer', '#ec4899'],
  financeiro: ['💰', 'Financeiro', '#22c55e'],
  outro: ['📌', 'Outro', '#94a3b8'],
};
const categoria = (c: string) => CATEGORIAS[c] ?? CATEGORIAS.outro;
const corDe = (c: string) => ({ '--cat': categoria(c)[2] }) as CSSProperties;

/** "14:00" vira "14h", "14:30" vira "14h30". */
const horaCurta = (t: string) => `${Number(t.slice(0, 2))}h${t.slice(3) === '00' ? '' : t.slice(3)}`;

function useAgenda(from: string, to: string) {
  return useQuery({ queryKey: ['agenda', from, to], queryFn: () => get<{ items: Compromisso[] }>(`/api/agenda?from=${from}&to=${to}`) });
}

/** Conta ou assinatura de Finanças, mostrada no dia dela. */
interface ItemFinanceiro {
  kind: 'conta' | 'assinatura';
  id: string;
  month: string;
  date: string;
  name: string;
  amountCents: number;
  status: 'paga' | 'atrasada' | 'vence_hoje' | 'a_vencer' | null;
  ownerId: string;
  shared: boolean;
}
/** A chave começa com "dashboard" para atualizar junto com tudo que mexe em dinheiro. */
function useFinanceiro(from: string, to: string) {
  return useQuery({ queryKey: ['dashboard', 'agenda', from, to], queryFn: () => get<{ items: ItemFinanceiro[] }>(`/api/agenda/finance?from=${from}&to=${to}`) });
}
const donoDe = (f: ItemFinanceiro) => (f.shared ? null : f.ownerId);

type Filtro = 'todos' | 'meus' | 'parceiro' | 'nossos';
type Mostra = (id: string | null) => boolean;
type Aberto = { tipo: 'novo'; data: string } | { tipo: 'compromisso'; c: Compromisso } | { tipo: 'tarefa'; t: Tarefa } | null;

const ABAS = [
  ['hoje', 'Hoje'],
  ['semana', 'Semana'],
  ['mes', 'Mês'],
  ['tarefas', 'Tarefas'],
  ['compras', 'Compras'],
] as const;

/* ---------- Página ---------- */

export function Agenda() {
  const me = useMe().data!;
  const hoje = useHoje();
  const [params, setParams] = useSearchParams();
  const aba = ABAS.find(([k]) => k === params.get('aba'))?.[0] ?? 'hoje';
  const setAba = (k: string) => setParams(k === 'hoje' ? {} : { aba: k }, { replace: true });
  const [filtro, setFiltro] = useState<Filtro>('todos');
  const [aberto, setAberto] = useState<Aberto>(null);
  const [novoTipo, setNovoTipo] = useState<'compromisso' | 'tarefa'>('compromisso');

  const mostra: Mostra = (id) => filtro === 'todos' || (filtro === 'nossos' ? id === null : filtro === 'meus' ? id === me.user.id : id === me.partner?.id);
  const criar = (tipo: 'compromisso' | 'tarefa', data = hoje) => {
    setNovoTipo(tipo);
    setAberto({ tipo: 'novo', data });
  };
  const fechar = () => setAberto(null);
  const abrir = (c: Compromisso) => setAberto({ tipo: 'compromisso', c });
  const escolheTipo = (
    <div className="campo">
      <Escolha
        label="O que criar"
        value={novoTipo}
        onChange={setNovoTipo}
        options={[
          ['compromisso', '📅 Compromisso'],
          ['tarefa', '🧹 Tarefa da casa'],
        ]}
      />
    </div>
  );

  return (
    <>
      <Cabecalho
        titulo="Agenda"
        sub="Compromissos e tarefas de vocês"
        acao={
          aba !== 'compras' && <button type="button" className="botao pequeno" onClick={() => criar(aba === 'tarefas' ? 'tarefa' : 'compromisso')}>
            + Novo
          </button>
        }
      />
      <div className="abas" role="tablist">
        {ABAS.map(([k, t]) => (
          <button key={k} type="button" role="tab" aria-selected={aba === k} onClick={() => setAba(k)}>
            {t}
          </button>
        ))}
      </div>
      {me.partner && aba !== 'compras' && (
        <div className="filtro-quem">
          <Escolha
            label="Mostrar de quem"
            value={filtro}
            onChange={setFiltro}
            options={[
              ['todos', 'Todos'],
              ['meus', 'Meus'],
              ['parceiro', `De ${me.partner.displayName}`],
              ['nossos', 'Nossos'],
            ]}
          />
        </div>
      )}
      {aba === 'hoje' && <Hoje hoje={hoje} mostra={mostra} onAbrir={abrir} onCriarTarefa={() => criar('tarefa')} />}
      {aba === 'semana' && <Semana hoje={hoje} mostra={mostra} onAbrir={abrir} />}
      {aba === 'mes' && <Mes hoje={hoje} mostra={mostra} onAbrir={abrir} onCriar={(d) => criar('compromisso', d)} />}
      {aba === 'compras' && <Compras />}
      {aba === 'tarefas' && <ListaTarefas mostra={mostra} onEditar={(t) => setAberto({ tipo: 'tarefa', t })} />}

      {aberto?.tipo === 'novo' && novoTipo === 'compromisso' && <FormCompromisso c={null} data={aberto.data} topo={escolheTipo} onClose={fechar} onCriado={(c) => c.category === 'compras' && abrir(c)} />}
      {aberto?.tipo === 'novo' && novoTipo === 'tarefa' && <FormTarefa t={null} topo={escolheTipo} onClose={fechar} />}
      {aberto?.tipo === 'compromisso' && <FormCompromisso c={aberto.c} data={aberto.c.date} onClose={fechar} />}
      {aberto?.tipo === 'tarefa' && <FormTarefa t={aberto.t} onClose={fechar} />}
    </>
  );
}

const Falhou = () => <Erro msg="Não consegui carregar. Confira sua internet." />;

/* ---------- Hoje ---------- */

function Hoje({ hoje, mostra, onAbrir, onCriarTarefa }: { hoje: string; mostra: Mostra; onAbrir: (c: Compromisso) => void; onCriarTarefa: () => void }) {
  const q = useAgenda(hoje, hoje);
  const itens = q.data?.items.filter((c) => mostra(c.forId)) ?? [];
  const financeiro = useFinanceiro(hoje, hoje).data?.items.filter((f) => mostra(donoDe(f))) ?? [];
  return (
    <>
      <section className="cartao" aria-labelledby="t-hoje">
        <div className="titulo-cartao">
          <h2 id="t-hoje">
            {DIAS[diaSemana(hoje)]}, {diaMes(hoje)}
          </h2>
        </div>
        {q.isLoading && <Loading />}
        {q.isError && <Falhou />}
        {q.data && itens.length === 0 && <p style={{ margin: 0 }}>Nenhum compromisso hoje.</p>}
        <Compromissos itens={itens} onAbrir={onAbrir} />
      </section>
      {financeiro.length > 0 && (
        <section className="cartao" aria-labelledby="t-contas-hoje">
          <div className="titulo-cartao">
            <h2 id="t-contas-hoje">💰 Contas de hoje</h2>
          </div>
          <Financeiro itens={financeiro} />
        </section>
      )}
      <ResumoCompras />
      <TarefasDoDia hoje={hoje} mostra={mostra} onCriar={onCriarTarefa} />
    </>
  );
}

/* ---------- Semana ---------- */

function Semana({ hoje, mostra, onAbrir }: { hoje: string; mostra: Mostra; onAbrir: (c: Compromisso) => void }) {
  const [salto, setSalto] = useState(0);
  const segunda = somaDias(segundaDe(hoje), salto * 7);
  const domingo = somaDias(segunda, 6);
  const tarefas = useSemana(segunda);
  const agenda = useAgenda(segunda, domingo);
  const financeiro = useFinanceiro(segunda, domingo).data?.items ?? [];
  return (
    <>
      <div className="seletor-mes">
        <button type="button" aria-label="Semana anterior" onClick={() => setSalto(salto - 1)}>
          ‹
        </button>
        <span>
          {diaMes(segunda)} a {diaMes(domingo)}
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
      {(tarefas.isError || agenda.isError) && <Falhou />}
      {(tarefas.isLoading || agenda.isLoading) && <Loading />}
      {tarefas.data &&
        agenda.data &&
        tarefas.data.days.map((d) => <CartaoDia key={d.date} dia={d} compromissos={agenda.data.items.filter((c) => c.date === d.date)} financeiro={financeiro.filter((f) => f.date === d.date)} hoje={hoje} mostra={mostra} onAbrir={onAbrir} />)}
    </>
  );
}

/** Um dia com os compromissos, as tarefas daquele dia e, recolhidas, as de todo dia. */
function CartaoDia({ dia, compromissos, financeiro, hoje, mostra, onAbrir, acao }: { dia: Dia; compromissos: Compromisso[]; financeiro: ItemFinanceiro[]; hoje: string; mostra: Mostra; onAbrir: (c: Compromisso) => void; acao?: ReactNode }) {
  const me = useMe().data!;
  const lista = useTarefas();
  const d = dia.date;
  const eventos = compromissos.filter((c) => mostra(c.forId));
  const contas = financeiro.filter((f) => mostra(donoDe(f)));
  const itens = ordena(me, dia.items.filter((i) => mostra(i.assigneeId)));
  const daSemana = itens.filter((i) => i.kind === 'semanal');
  const diarias = itens.filter((i) => i.kind === 'diaria');
  const linha = (i: ItemDia) => <Linha key={i.choreId} i={i} date={d} hoje={hoje} tarefas={lista.data?.items ?? []} />;
  return (
    <section className={`cartao dia-semana ${d === hoje ? 'hoje' : ''}`} aria-label={`${DIAS[diaSemana(d)]}, ${diaMes(d)}`}>
      <div className="titulo-cartao">
        <h2>
          {DIAS[diaSemana(d)]} <small>{diaMes(d)}</small> {d === hoje && <span className="etiqueta">hoje</span>}
        </h2>
        {acao}
      </div>
      {eventos.length + contas.length + itens.length === 0 && <p className="nada">Dia livre</p>}
      <Compromissos itens={eventos} onAbrir={onAbrir} />
      <Financeiro itens={contas} />
      {daSemana.length > 0 && <ul className="afazeres">{daSemana.map(linha)}</ul>}
      {diarias.length > 0 && (
        <details>
          <summary>
            Tarefas de todo dia ({d <= hoje ? `${diarias.filter((i) => i.done).length} de ${diarias.length}` : diarias.length}) <span aria-hidden>▾</span>
          </summary>
          <ul className="afazeres">{diarias.map(linha)}</ul>
        </details>
      )}
    </section>
  );
}

/* ---------- Mês ---------- */

function Mes({ hoje, mostra, onAbrir, onCriar }: { hoje: string; mostra: Mostra; onAbrir: (c: Compromisso) => void; onCriar: (d: string) => void }) {
  const [mes, setMes] = useState(mesAtual());
  const [dia, setDia] = useState(hoje);
  const inicio = segundaDe(`${mes}-01`);
  const fim = somaDias(segundaDe(somaDias(`${somaMes(mes, 1)}-01`, -1)), 6);
  const q = useAgenda(inicio, fim);
  const tarefas = useSemana(segundaDe(dia));
  const itens = q.data?.items.filter((c) => mostra(c.forId)) ?? [];
  const financeiro = useFinanceiro(inicio, fim).data?.items.filter((f) => mostra(donoDe(f))) ?? [];
  const dias: string[] = [];
  for (let d = inicio; d <= fim; d = somaDias(d, 1)) dias.push(d);
  const cats = Object.keys(CATEGORIAS).filter((k) => itens.some((c) => c.category === k) || (k === 'financeiro' && financeiro.length > 0));
  const doDia = tarefas.data?.days.find((d) => d.date === dia);

  return (
    <>
      <SeletorMes
        mes={mes}
        onChange={(m) => {
          setMes(m);
          setDia(m === hoje.slice(0, 7) ? hoje : `${m}-01`);
        }}
      />
      <section className="cartao">
        <div className="calendario" role="group" aria-label="Dias do mês">
          {SEG_A_DOM.map((d) => (
            <span key={d} className="sem" aria-hidden>
              {DIAS[d].slice(0, 3)}
            </span>
          ))}
          {dias.map((d) => {
            const doMesmoDia = itens.filter((c) => c.date === d);
            const contas = financeiro.filter((f) => f.date === d).length;
            const cores = [...new Set([...doMesmoDia.map((c) => c.category), ...(contas ? ['financeiro'] : [])])].slice(0, 4);
            return (
              <button
                key={d}
                type="button"
                className={`${d.slice(0, 7) === mes ? '' : 'fora'} ${d === hoje ? 'hoje' : ''}`}
                aria-pressed={d === dia}
                aria-current={d === hoje ? 'date' : undefined}
                aria-label={`${diaMes(d)}${doMesmoDia.length ? `, ${doMesmoDia.length} ${doMesmoDia.length === 1 ? 'compromisso' : 'compromissos'}` : ''}${contas ? `, ${contas} ${contas === 1 ? 'conta' : 'contas'}` : ''}`}
                onClick={() => setDia(d)}
              >
                {Number(d.slice(8))}
                <span className="pontos" aria-hidden>
                  {cores.map((c) => (
                    <i key={c} style={corDe(c)} />
                  ))}
                </span>
              </button>
            );
          })}
        </div>
        {q.isError && <Falhou />}
        {cats.length > 0 && (
          <p className="legenda">
            {cats.map((c) => (
              <span key={c} style={corDe(c)}>
                <i aria-hidden /> {categoria(c)[1]}
              </span>
            ))}
          </p>
        )}
      </section>
      {tarefas.isError && <Falhou />}
      {doDia && (
        <CartaoDia
          dia={doDia}
          compromissos={itens.filter((c) => c.date === dia)}
          financeiro={financeiro.filter((f) => f.date === dia)}
          hoje={hoje}
          mostra={mostra}
          onAbrir={onAbrir}
          acao={
            <button type="button" className="botao-link" onClick={() => onCriar(dia)}>
              + neste dia
            </button>
          }
        />
      )}
    </>
  );
}

/* ---------- Contas e assinaturas ---------- */

function Financeiro({ itens }: { itens: ItemFinanceiro[] }) {
  if (itens.length === 0) return null;
  return (
    <ul className="afazeres">
      {itens.map((f) => (
        <li key={f.kind + f.id + f.month} className="compromisso" style={corDe('financeiro')}>
          <Link to={f.kind === 'conta' ? `/contas?mes=${f.month}&conta=${f.id}` : `/assinaturas?mes=${f.month}&assinatura=${f.id}`} className="abrir" style={{ textDecoration: 'none' }}>
            <span className="cat" aria-hidden>
              {f.kind === 'conta' ? '🧾' : '🔁'}
            </span>
            <span className="meio">
              <span className="nome-tarefa">{f.name}</span>
              <small className={f.status === 'paga' ? 'verde' : f.status === 'atrasada' ? 'vermelho' : ''}>
                {f.kind === 'assinatura' ? 'Assinatura' : f.status === 'paga' ? '✓ Paga' : f.status === 'atrasada' ? 'Atrasada' : f.status === 'vence_hoje' ? 'Vence hoje' : 'A pagar'}
              </small>
            </span>
            <b>{brl(f.amountCents)}</b>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/* ---------- Um compromisso ---------- */

function Compromissos({ itens, onAbrir }: { itens: Compromisso[]; onAbrir?: (c: Compromisso) => void }) {
  if (itens.length === 0) return null;
  return (
    <ul className="afazeres">
      {itens.map((c) => (
        <LinhaCompromisso key={c.id + c.date} c={c} onAbrir={onAbrir} />
      ))}
    </ul>
  );
}

function LinhaCompromisso({ c, onAbrir }: { c: Compromisso; onAbrir?: (c: Compromisso) => void }) {
  const me = useMe().data!;
  const { busy, run } = useAcao();
  const [compra, setCompra] = useState<Compra | null>(null);
  const compras = useCompras(c.category === 'compras').data?.items.filter((i) => i.eventId === c.id && i.eventDate === c.date && !i.bought).length ?? 0;
  const autor = c.done && pessoa(me, c.done.by);
  const quem = c.forId ? (c.forId === me.user.id ? 'Você' : pessoa(me, c.forId)?.displayName) : 'Vocês dois';
  const quando = c.startTime ? `${horaCurta(c.startTime)}${c.endTime ? ` às ${horaCurta(c.endTime)}` : ''}` : 'Dia todo';

  async function tocar() {
    if (c.done) {
      if (c.done.by !== me.user.id) return toast(`${autor?.displayName ?? 'A outra pessoa'} marcou. Só quem marcou pode desfazer.`);
      if (confirm(`Desmarcar "${c.title}"?`)) await run(() => del(`/api/agenda/${c.id}/done?day=${c.date}`), { ok: 'Desmarcado.', keys: KEYS });
      return;
    }
    if (c.category === 'compras') {
      // Concluir uma compra também guarda o que foi comprado e oferece lançar o valor.
      const r = await run(() => post<{ already: boolean; done: Feito; trip: Compra }>('/api/shopping/finish', { eventId: c.id, day: c.date }), { keys: [...KEYS, ['shopping']] });
      if (r) toast(r.already ? `Já estava concluído por ${nome(me, r.done.by)}.` : 'Compra feita! 🎉');
      if (r && !r.trip.launched && !r.trip.dismissed) setCompra(r.trip);
      return;
    }
    const r = await run(() => post<{ already: boolean; done: Feito }>(`/api/agenda/${c.id}/done`, { day: c.date }), { keys: KEYS });
    if (r) toast(r.already ? `Já estava concluído por ${nome(me, r.done.by)}.` : 'Concluído! 🎉');
  }

  const conteudo = (
    <>
      <span className="cat" aria-hidden>
        {categoria(c.category)[0]}
      </span>
      <span className="meio">
        <span className="nome-tarefa">
          {c.title} {c.private && <span title="Só você vê">🔒</span>}
        </span>
        <small>
          <span className="hora">{quando}</span>
          {c.done
            ? ` · Feito por ${nome(me, c.done.by)} ${quandoFez(c.done, c.date)}`
            : [me.partner && quem, c.place, compras > 0 && `falta comprar ${compras}`].filter(Boolean).map((t) => ` · ${t}`)}
        </small>
      </span>
    </>
  );
  return (
    <li className={`compromisso ${c.done ? 'feita' : ''}`} style={corDe(c.category)}>
      <button
        type="button"
        className="tique"
        disabled={busy}
        aria-pressed={!!c.done}
        aria-label={c.done ? `${c.title}: concluído` : `Concluir "${c.title}"`}
        style={autor ? { background: autor.color, borderColor: autor.color } : undefined}
        onClick={tocar}
      >
        {c.done ? '✓' : ''}
      </button>
      {onAbrir ? (
        <button type="button" className="abrir" onClick={() => onAbrir(c)}>
          {conteudo}
        </button>
      ) : (
        <Link to="/agenda" className="abrir" style={{ textDecoration: 'none' }}>
          {conteudo}
        </Link>
      )}
      {autor ? <Avatar person={autor} size={34} /> : <Responsavel me={me} id={c.forId} />}
      {compra && <FolhaValor compra={compra} onClose={() => setCompra(null)} />}
    </li>
  );
}

/* ---------- Criar e editar ---------- */

const REPETE: [Repete, string][] = [
  ['nao', 'Não repete'],
  ['semana', 'Toda semana'],
  ['mes', 'Todo mês'],
  ['dias', 'Dias escolhidos'],
];

function FormCompromisso({ c, data, topo, onClose, onCriado }: { c: Compromisso | null; data: string; topo?: ReactNode; onClose: () => void; onCriado?: (c: Compromisso) => void }) {
  const me = useMe().data!;
  const { busy, erro, setErro, run } = useAcao();
  const [titulo, setTitulo] = useState(c?.title ?? '');
  const [dia, setDia] = useState(data);
  const [ini, setIni] = useState(c?.startTime ?? '');
  const [fim, setFim] = useState(c?.endTime ?? '');
  const [quem, setQuem] = useState(c ? (c.forId ?? 'nos') : me.partner ? 'nos' : me.user.id);
  const [cat, setCat] = useState(c?.category ?? 'casa');
  const [local, setLocal] = useState(c?.place ?? '');
  const [obs, setObs] = useState(c?.notes ?? '');
  const [repete, setRepete] = useState<Repete>(c?.repeat ?? 'nao');
  const [dias, setDias] = useState<number[]>(c?.weekdays ?? []);
  const [lembrete, setLembrete] = useState(String(c ? (c.remind ?? 'nao') : 60));
  const [ate, setAte] = useState(c?.until ?? '');
  const [soEu, setSoEu] = useState(c?.private ?? false);
  /** Em compromisso que se repete: o que a pessoa quer fazer, antes de escolher se é só este dia. */
  const [pergunta, setPergunta] = useState<'salvar' | 'apagar' | null>(null);
  const meu = quem === me.user.id;
  const possoEsconder = !!me.partner && meu && (!c || c.ownerId === me.user.id);
  const repetia = !!c && c.repeat !== 'nao';

  async function gravar(scope: 'dia' | 'proximos') {
    const body = {
      title: titulo,
      date: dia,
      startTime: ini || null,
      endTime: fim || null,
      forId: quem === 'nos' ? null : quem,
      private: possoEsconder && soEu,
      category: cat,
      place: local || null,
      notes: obs || null,
      repeat: repete,
      weekdays: repete === 'dias' ? dias : [],
      until: repete !== 'nao' && ate ? ate : null,
      remind: lembrete === 'nao' ? null : Number(lembrete),
    };
    const ok = c
      ? await run(() => patch(`/api/agenda/${c.id}`, { ...body, day: c.date, scope, version: c.version }), { ok: 'Compromisso salvo.', keys: KEYS })
      : await run(() => post<Compromisso>('/api/agenda', body), { ok: 'Compromisso criado.', keys: KEYS });
    if (!ok) return setPergunta(null);
    onClose();
    if (!c) onCriado?.(ok as Compromisso);
  }

  async function apagar(scope: 'dia' | 'proximos') {
    if (await run(() => del(`/api/agenda/${c!.id}?day=${c!.date}&scope=${scope}`), { ok: 'Compromisso apagado.', keys: KEYS })) onClose();
    else setPergunta(null);
  }

  function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (!titulo.trim()) return setErro('Escreva o compromisso.');
    if (!dia) return setErro('Escolha o dia.');
    if (fim && !ini) return setErro('Escolha a hora de início.');
    if (fim && fim <= ini) return setErro('A hora do fim precisa ser depois do início.');
    if (repete === 'dias' && !dias.length) return setErro('Escolha pelo menos um dia da semana.');
    if (repete !== 'nao' && ate && ate < dia) return setErro('A repetição precisa terminar depois do começo.');
    setErro(null);
    // Mudou a repetição: só faz sentido para este e os próximos.
    const mudouRegra = repetia && (repete !== c.repeat || (ate || null) !== c.until || (repete === 'dias' && [...dias].sort().join() !== [...c.weekdays].sort().join()));
    if (repetia && !mudouRegra) return setPergunta('salvar');
    void gravar('proximos');
  }

  if (pergunta) {
    const fazer = pergunta === 'salvar' ? gravar : apagar;
    return (
      <Folha titulo={pergunta === 'salvar' ? 'Mudar em quais dias?' : 'Apagar em quais dias?'} onClose={() => setPergunta(null)}>
        <p style={{ marginTop: 0 }}>
          "{c!.title}" se repete. {pergunta === 'salvar' ? 'A mudança vale' : 'Apagar'} só em {diaMes(c!.date)} ou também nos próximos? Os dias que já passaram ficam como estão.
        </p>
        <div className="linha-botoes" style={{ flexDirection: 'column' }}>
          <button type="button" className={`botao ${pergunta === 'apagar' ? 'perigo' : ''}`} disabled={busy} onClick={() => fazer('dia')}>
            Só este dia
          </button>
          <button type="button" className={`botao ${pergunta === 'apagar' ? 'perigo' : 'secundario'}`} disabled={busy} onClick={() => fazer('proximos')}>
            Este e os próximos
          </button>
          <button type="button" className="botao-link" disabled={busy} onClick={() => setPergunta(null)}>
            Voltar
          </button>
        </div>
      </Folha>
    );
  }

  return (
    <Folha titulo={c ? 'Editar compromisso' : 'Novo compromisso'} onClose={onClose}>
      {topo}
      {c && c.category === 'compras' && !c.done && (
        <section style={{ marginBottom: 18 }}>
          <h3 className="grupo-titulo" style={{ margin: '0 0 6px' }}>
            🛒 O que comprar
          </h3>
          <ListaItens eventId={c.id} day={c.date} />
        </section>
      )}
      <form onSubmit={salvar} noValidate>
        <Campo id="titulo" label="Compromisso">
          <input id="titulo" type="text" maxLength={80} value={titulo} placeholder="Ex.: Consulta, mercado, cinema" onChange={(e) => setTitulo(e.target.value)} />
        </Campo>
        <div className="campo">
          <span className="rotulo">Categoria</span>
          <Escolha label="Categoria" value={cat} onChange={setCat} options={Object.entries(CATEGORIAS).map(([k, [icone, n]]) => [k, `${icone} ${n}`])} />
          {!c && cat === 'compras' && <span className="dica">Depois de salvar, a lista do que comprar abre aqui.</span>}
        </div>
        <Campo id="dia" label="Dia">
          <input id="dia" type="date" value={dia} onChange={(e) => setDia(e.target.value)} />
        </Campo>
        <div className="duas-colunas">
          <Campo id="ini" label="Começa">
            <input id="ini" type="time" value={ini} onChange={(e) => setIni(e.target.value)} />
          </Campo>
          <Campo id="fim" label="Termina">
            <input id="fim" type="time" value={fim} onChange={(e) => setFim(e.target.value)} />
          </Campo>
        </div>
        <p className="dica-hora">
          Sem hora, vale para o dia todo.
        </p>
        {me.partner && (
          <div className="campo">
            <span className="rotulo">De quem é</span>
            <Escolha
              label="De quem é"
              value={quem}
              onChange={setQuem}
              options={[
                [me.user.id, 'Eu'],
                [me.partner.id, me.partner.displayName],
                ['nos', '💜 Nós dois'],
              ]}
            />
          </div>
        )}
        {possoEsconder && (
          <Interruptor checked={soEu} onChange={setSoEu}>
            🔒 Só eu vejo
          </Interruptor>
        )}
        <div className="campo">
          <span className="rotulo">🔔 Lembrete no celular</span>
          <Escolha
            label="Lembrete"
            value={!ini && lembrete === '15' ? '60' : lembrete}
            onChange={setLembrete}
            options={
              ini
                ? [
                    ['1440', '1 dia antes'],
                    ['60', '1 hora antes'],
                    ['15', '15 min antes'],
                    ['nao', 'Sem lembrete'],
                  ]
                : [
                    ['1440', 'Na véspera, 9h'],
                    ['60', 'No dia, 9h'],
                    ['nao', 'Sem lembrete'],
                  ]
            }
          />
          {me.partner && lembrete !== 'nao' && <span className="dica">{quem === 'nos' ? 'Chega para os dois.' : `Chega só para ${meu ? 'você' : me.partner.displayName}.`}</span>}
        </div>
        <div className="campo">
          <span className="rotulo">Repetir</span>
          <Escolha label="Repetir" value={repete} onChange={setRepete} options={REPETE} />
        </div>
        {repete === 'dias' && (
          <div className="campo">
            <span className="rotulo">Em quais dias</span>
            <div className="dias" role="group" aria-label="Dias da semana">
              {SEG_A_DOM.map((d) => (
                <button key={d} type="button" aria-label={DIAS[d]} aria-pressed={dias.includes(d)} onClick={() => setDias((x) => (x.includes(d) ? x.filter((y) => y !== d) : [...x, d]))}>
                  {DIAS[d].slice(0, 3)}
                </button>
              ))}
            </div>
          </div>
        )}
        {repete !== 'nao' && (
          <Campo id="ate" label="Repete até (opcional)">
            <input id="ate" type="date" value={ate} min={dia} onChange={(e) => setAte(e.target.value)} />
          </Campo>
        )}
        <Campo id="local" label="Local (opcional)">
          <input id="local" type="text" maxLength={80} value={local} onChange={(e) => setLocal(e.target.value)} />
        </Campo>
        <Campo id="obs" label="Observação (opcional)">
          <textarea id="obs" rows={2} maxLength={300} value={obs} onChange={(e) => setObs(e.target.value)} />
        </Campo>
        <Erro msg={erro} />
        <button type="submit" className="botao" disabled={busy}>
          {busy ? 'Salvando...' : 'Salvar compromisso'}
        </button>
      </form>
      {c && (
        <div className="linha-botoes">
          <button
            type="button"
            className="botao perigo"
            disabled={busy}
            onClick={() => {
              if (repetia) return setPergunta('apagar');
              if (confirm(`Apagar "${c.title}"?`)) void apagar('proximos');
            }}
          >
            Apagar
          </button>
        </div>
      )}
    </Folha>
  );
}

/* ---------- No Início ---------- */

/** De hoje até 30 dias à frente; o Início usa para o quadro de hoje e para o próximo compromisso. */
const useProximos = (hoje: string) => useAgenda(hoje, somaDias(hoje, 30));

export function CompromissosDeHoje() {
  const hoje = useHoje();
  const itens = useProximos(hoje).data?.items.filter((c) => c.date === hoje) ?? [];
  if (itens.length === 0) return null;
  return (
    <section className="cartao" aria-labelledby="t-compromissos">
      <div className="titulo-cartao">
        <h2 id="t-compromissos">📅 Hoje na agenda</h2>
      </div>
      <Compromissos itens={itens} />
    </section>
  );
}

/** Próximo compromisso depois de hoje (os de hoje já têm quadro próprio). */
export function useProximoCompromisso(hoje: string) {
  const c = useProximos(hoje).data?.items.find((x) => x.date > hoje && !x.done);
  if (!c) return null;
  const quando = c.date === somaDias(hoje, 1) ? 'amanhã' : c.date <= somaDias(hoje, 6) ? DIAS[diaSemana(c.date)].toLowerCase() : diaMes(c.date);
  return { title: c.title, quando: `${quando}${c.startTime ? ` às ${horaCurta(c.startTime)}` : ''}` };
}
