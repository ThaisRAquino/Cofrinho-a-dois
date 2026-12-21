import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useMe } from '../hooks';
import { Avatar } from '../components/Avatar';
import { Boneco, useAnimar, useBoneco } from './Chibi';
import { DURACAO, type Acao } from './poses';

interface Reacao {
  n: number;
  quem: 'eu' | 'par' | 'dois';
  acao: Acao;
  texto: string;
  moedas?: number;
  chuva?: 'moeda' | 'brilho' | 'coracao';
}
type Nova = Omit<Reacao, 'n'>;

/** O que eu acabei de fazer no app, pela resposta do servidor. Só o que deu certo chega aqui. */
export function reacaoDe(method: string, path: string, data: any): Nova | null {
  if (method !== 'POST') return null;
  const p = path.split('?')[0];
  if (/^\/api\/(chores\/[^/]+\/done\/[^/]+|agenda\/[^/]+\/done)$/.test(p)) return data?.already ? null : { quem: 'eu', acao: 'moedas', texto: 'Feito!', moedas: data?.moedas, chuva: 'moeda' };
  if (p === '/api/shopping/finish') return { quem: 'eu', acao: 'moedas', texto: 'Compra feita!', moedas: data?.moedas, chuva: 'moeda' };
  if (/^\/api\/(bills\/[^/]+\/months|cards\/[^/]+\/invoices)\/[^/]+\/pay$/.test(p)) return data?.alreadyPaid ? null : { quem: 'eu', acao: 'festa', texto: 'Conta paga! 🎉', chuva: 'brilho' };
  if (/^\/api\/goals\/[^/]+\/marks$/.test(p)) return { quem: 'dois', acao: 'juntos', texto: 'Mais pertinho do sonho! 💜', chuva: 'coracao' };
  if (/^\/api\/(expenses|incomes|purchases|parcelados)$/.test(p)) return { quem: 'eu', acao: 'anotar', texto: 'Anotado no caderninho!' };
  return null;
}
/** O que a outra pessoa fez agora, em algo que os dois veem. */
export function reacaoDoPar(acao: string, nome: string): Nova | null {
  const t: Record<string, Nova> = {
    tarefa: { quem: 'par', acao: 'festa', texto: `${nome} fez uma tarefa da casa!`, chuva: 'brilho' },
    compromisso: { quem: 'par', acao: 'festa', texto: `${nome} concluiu um compromisso!`, chuva: 'brilho' },
    compra: { quem: 'par', acao: 'festa', texto: `${nome} fez as compras!`, chuva: 'brilho' },
    conta: { quem: 'par', acao: 'festa', texto: `${nome} pagou uma conta! 🎉`, chuva: 'brilho' },
    meta: { quem: 'dois', acao: 'juntos', texto: `${nome} guardou mais um pouquinho! 💜`, chuva: 'coracao' },
    anotar: { quem: 'par', acao: 'anotar', texto: `${nome} anotou no caderninho` },
  };
  return t[acao] ?? null;
}

/** Os chibizinhos por cima de qualquer tela: aparecem, reagem por uns 2 segundos e vão embora. Nunca bloqueiam o toque. */
export function Reacoes() {
  const me = useMe().data;
  const qc = useQueryClient();
  const [r, setR] = useState<Reacao | null>(null);
  const n = useRef(0);
  const par = me?.partner;
  const eu = me?.user.id;
  const boneco = useBoneco(eu);
  const bonecoPar = useBoneco(par?.id);
  const mexe = useAnimar();

  useEffect(() => {
    const mostra = (x: Nova | null) => x && setR({ ...x, n: ++n.current });
    const feito = (e: Event) => {
      const { method, path, data } = (e as CustomEvent).detail;
      const x = reacaoDe(method, path, data);
      if (!x) return;
      mostra(x);
      qc.invalidateQueries({ queryKey: ['chibi'] });
    };
    const doPar = (e: Event) => {
      const m = (e as CustomEvent).detail;
      if (m?.type === 'chibi.acao' && m.by !== eu && par) mostra(reacaoDoPar(m.data?.acao, par.displayName));
    };
    window.addEventListener('cofrinho:feito', feito);
    window.addEventListener('cofrinho:evento', doPar);
    return () => {
      window.removeEventListener('cofrinho:feito', feito);
      window.removeEventListener('cofrinho:evento', doPar);
    };
  }, [eu, par, qc]);

  useEffect(() => {
    if (!r) return;
    const t = setTimeout(() => setR(null), (DURACAO[r.acao] ?? 2) * 1000 + 150);
    return () => clearTimeout(t);
  }, [r]);

  if (!r || !me) return null;
  const larg = r.quem === 'dois' && bonecoPar ? 138 : 158;
  const um = (quem: 'eu' | 'par', lado: number) => {
    const b = quem === 'eu' ? boneco : bonecoPar;
    const p = quem === 'eu' ? me.user : par;
    if (!p) return null;
    return b ? <Boneco key={quem} {...b} acao={r.acao} vez={r.n} largura={larg} lado={lado} semente={quem === 'eu' ? 0 : 1} rotulo={`Chibizinho de ${p.displayName}`} /> : <Avatar key={quem} person={p} size={64} />;
  };
  return (
    <div className={`reacao ${mexe ? '' : 'parada'}`} key={r.n}>
      <div className="balao" role="status">
        {r.texto}
        {!!r.moedas && (
          <b className="ganho">
            {' '}
            +{r.moedas} <Moeda />
          </b>
        )}
      </div>
      <div className="reacao-palco">
        {r.quem !== 'par' && um('eu', r.quem === 'dois' ? -1 : 0)}
        {r.quem !== 'eu' && um('par', r.quem === 'dois' ? 1 : 0)}
        {mexe && r.chuva && <Chuva tipo={r.chuva} semente={r.n} />}
      </div>
    </div>
  );
}

export const Moeda = ({ tam = 17 }: { tam?: number }) => (
  <svg className="moeda" width={tam} height={tam} viewBox="0 0 24 24" role="img" aria-label="moedinhas">
    <circle cx="12" cy="12" r="11" fill="#c97f12" />
    <circle cx="12" cy="11.4" r="10" fill="#ffd45e" />
    <circle cx="12" cy="11.4" r="7.4" fill="none" stroke="#e9a52a" strokeWidth="1.5" />
    <path d="M12 16.2C7.6 13 7.4 9.2 9.9 8.8c1.2-.2 1.9.6 2.1 1.2.2-.6.9-1.4 2.1-1.2 2.5.4 2.3 4.2-2.1 7.4z" fill="#d98a16" />
    <path d="M5 8.5C6.2 5.8 8.2 4.4 10.5 4" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" fill="none" opacity=".85" />
  </svg>
);

function Chuva({ tipo, semente }: { tipo: 'moeda' | 'brilho' | 'coracao'; semente: number }) {
  const acaso = (i: number, k: number) => {
    const x = Math.sin(semente * 12.9 + i * 78.2 + k * 37.7) * 43758.5;
    return x - Math.floor(x);
  };
  return (
    <div className="chuva" aria-hidden>
      {Array.from({ length: 13 }, (_, i) => (
        <span
          key={i}
          style={
            {
              left: `${4 + ((i * 61 + acaso(i, 1) * 22) % 92)}%`,
              animationDelay: `${(i % 7) * 0.09 + acaso(i, 2) * 0.12}s`,
              animationDuration: `${0.95 + acaso(i, 3) * 0.4}s`,
              '--gira': `${(acaso(i, 4) - 0.5) * 540}deg`,
              '--desvio': `${(acaso(i, 5) - 0.5) * 46}px`,
            } as React.CSSProperties
          }
        >
          {tipo === 'moeda' ? <Moeda tam={16 + acaso(i, 6) * 9} /> : tipo === 'coracao' ? ['💜', '💗', '✨'][i % 3] : ['✨', '⭐', '✨'][i % 3]}
        </span>
      ))}
    </div>
  );
}
