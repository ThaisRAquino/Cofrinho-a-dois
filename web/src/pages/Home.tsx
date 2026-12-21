import { Link, useOutletContext } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { get } from '../api';
import { useMe } from '../hooks';
import { InstallApp } from '../components/InstallApp';
import { Avatar } from '../components/Avatar';
import { Palquinho } from '../chibi/Palquinho';
import { useBoneco } from '../chibi/Chibi';
import { brl, diaMes, diasAte, hojeSP, mesAtual, nomeMes, TZ } from '../ui';
import { CompromissosDeHoje, useProximoCompromisso } from './Agenda';
import { useCompras } from './Compras';
import { resumoSemana, TarefasDeHoje, useHoje, useSemanaAtual } from './Chores';
import type { Dashboard } from './Finance';

/** Uma por dia, sempre a mesma para os dois. */
const MENSAGENS = [
  'Um passo de cada vez também é chegar longe.',
  'Vocês formam um time bonito de ver.',
  'O que é dividido a dois pesa metade.',
  'Hoje é um bom dia para cuidar do que importa.',
  'Pequenos cuidados de hoje viram a tranquilidade de amanhã.',
  'Casa em paz começa com um ajudando o outro.',
  'Cada quadradinho marcado é um sonho mais perto.',
  'Não precisa fazer tudo hoje. Precisa só começar.',
  'Que o dia seja leve e o café esteja quentinho.',
  'Organizar a vida juntos também é um jeito de dizer "eu te amo".',
  'Já repararam no tanto que vocês conquistaram até aqui?',
  'Deixem um tempinho hoje para não fazer nada juntos.',
  'Constância vale mais que perfeição.',
  'Um "obrigada" ou um "obrigado" hoje faz o dia do outro.',
];

function saudacao() {
  const h = Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
  return h >= 5 && h < 12 ? 'Bom dia' : h >= 12 && h < 18 ? 'Boa tarde' : 'Boa noite';
}

export function Home() {
  const me = useMe().data!;
  const { live } = useOutletContext<{ live: boolean }>();
  const hoje = useHoje();
  const mes = mesAtual();
  const d = useQuery({ queryKey: ['dashboard', mes], queryFn: () => get<Dashboard>(`/api/dashboard?month=${mes}`) }).data;
  const semana = resumoSemana(useSemanaAtual(hoje).data?.days, hoje);
  const proximo = useProximoCompromisso(hoje);
  const compras = useCompras().data?.items.filter((i) => !i.bought) ?? [];
  const metas = d?.goals ?? [];
  const temChibi = !!useBoneco(me.user.id);
  const guardado = metas.reduce((s, g) => s + g.savedCents, 0);

  return (
    <>
      <header className="topo">
        <div>
          <div className="ola">{saudacao()},</div>
          <div className="nome">{me.user.displayName} 💜</div>
          <span className={`vivo ${live ? 'on' : ''}`} aria-live="polite">
            <span className="ponto" aria-hidden />
            {live ? 'Sincronizado ao vivo' : 'Conectando...'}
          </span>
        </div>
        {!temChibi && (
          <div className="dupla">
            <Avatar person={me.user} size={56} />
            {me.partner && <Avatar person={me.partner} size={56} />}
          </div>
        )}
      </header>

      {temChibi && <Palquinho me={me} hoje={hoje} contas={d?.bills.toPay} />}

      <p className="recadinho">
        <span aria-hidden>💌</span> {MENSAGENS[Math.floor(Date.parse(hoje) / 86400000) % MENSAGENS.length]}
      </p>

      <InstallApp compact />

      <CompromissosDeHoje />

      <TarefasDeHoje />

      {d && d.bills.count + d.bills.toPay.length > 0 && <ContasAPagar contas={d.bills.toPay} mes={d.month} />}

      <h2 className="grupo-titulo">Como estamos</h2>
      <div className="modulos">
        <Link className="modulo" to="/financas">
          <span className="emoji" aria-hidden>
            💰
          </span>
          <span className="titulo">Finanças</span>
          <span className="sub">
            {!d ? (
              'Carregando...'
            ) : d.incomeCents === 0 && d.outCents === 0 ? (
              'Comece lançando as entradas do mês'
            ) : (
              <>
                Saldo do mês <b className={d.balanceCents < 0 ? 'vermelho' : 'verde'}>{brl(d.balanceCents)}</b>
              </>
            )}
          </span>
        </Link>
        <Link className="modulo" to="/agenda">
          <span className="emoji" aria-hidden>
            📅
          </span>
          <span className="titulo">Agenda</span>
          <span className="sub">
            {proximo ? (
              <>
                {proximo.title}: <b>{proximo.quando}</b>
              </>
            ) : semana.total === 0 ? (
              'Montem a rotina da casa'
            ) : (
              <>
                Tarefas da semana, até hoje: <b>{semana.feitos} de {semana.total} feitos</b>
              </>
            )}
          </span>
        </Link>
        <Link className="modulo" to="/agenda?aba=compras">
          <span className="emoji" aria-hidden>
            🛒
          </span>
          <span className="titulo">Compras</span>
          <span className="sub">{compras.length === 0 ? 'Nada na lista agora' : <b>{compras.length === 1 ? 'Falta 1 item' : `Faltam ${compras.length} itens`}</b>}</span>
        </Link>
        <Link className="modulo" to="/metas">
          <span className="emoji" aria-hidden>
            🪙
          </span>
          <span className="titulo">Metas</span>
          <span className="sub">
            {metas.length === 0 ? (
              'Qual é o próximo sonho?'
            ) : (
              <>
                {metas.length === 1 ? `${metas[0].name}: ${metas[0].percent}%` : `${metas.length} metas`} · guardado <b>{brl(guardado)}</b>
              </>
            )}
          </span>
        </Link>
      </div>
    </>
  );
}

/** Só o que falta pagar no mês (e o que ficou atrasado). Pagou, sai daqui e fica em Finanças. */
function ContasAPagar({ contas, mes }: { contas: Dashboard['bills']['toPay']; mes: string }) {
  const linha = (c: (typeof contas)[number]) => {
    const dias = diasAte(c.dueDate);
    const atrasada = c.dueDate < hojeSP();
    return (
      <li key={c.id + c.month}>
        <Link to={`/contas?mes=${c.month}&conta=${c.id}`} className={atrasada ? 'vermelho' : ''} style={{ flex: 1, minWidth: 0 }}>
          {c.name}
          <br />
          <small className="quando">{atrasada ? `atrasada desde ${diaMes(c.dueDate)}` : dias === 0 ? 'vence hoje' : dias === 1 ? 'vence amanhã' : `vence ${diaMes(c.dueDate)}`}</small>
        </Link>
        <b className={atrasada ? 'vermelho' : ''}>{brl(c.amountCents)}</b>
      </li>
    );
  };
  const nome = nomeMes(mes, false);
  return (
    <section className="cartao" aria-labelledby="t-pagar">
      <div className="titulo-cartao">
        <h2 id="t-pagar">🧾 A pagar em {nome}</h2>
        {contas.length > 0 && <b>{brl(contas.reduce((s, c) => s + c.amountCents, 0))}</b>}
      </div>
      {contas.length === 0 ? (
        <p style={{ margin: 0 }}>Tudo pago em {nome}! 🎉 As próximas aparecem quando virar o mês.</p>
      ) : (
        <>
          <ul className="lista">{contas.slice(0, 5).map(linha)}</ul>
          {contas.length > 5 && (
            <details>
              <summary className="botao-link">ver mais {contas.length - 5}</summary>
              <ul className="lista">{contas.slice(5).map(linha)}</ul>
            </details>
          )}
        </>
      )}
    </section>
  );
}
