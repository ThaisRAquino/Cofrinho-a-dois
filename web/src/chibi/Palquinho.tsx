import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { MeResponse } from '../api';
import { hojeSP } from '../ui';
import { useProximos } from '../pages/Agenda';
import { useSemanaAtual } from '../pages/Chores';
import { Boneco, useBoneco } from './Chibi';
import type { Acao } from './poses';

let jaAcenou = false;

/** Como está o dia, sem repetir os números que já aparecem nos quadros de baixo. */
export function climaDoDia(o: { vencendo: 'atrasada' | 'hoje' | null; tarefas: boolean; compromissos: boolean; contaPerto: boolean }): { acao: Acao; texto: string } {
  if (o.vencendo) return { acao: 'preocupado', texto: o.vencendo === 'hoje' ? 'Tem conta vencendo hoje. Vamos ver isso juntos?' : 'Uma conta ficou para trás. A gente resolve juntinho!' };
  const tem = [o.tarefas && 'tarefinha da casa', o.compromissos && 'compromisso', o.contaPerto && 'conta chegando'].filter(Boolean) as string[];
  if (!tem.length) return { acao: 'descanso', texto: 'Tudo em dia por aqui! Hora de descansar um pouquinho ☕' };
  const lista = tem.length > 1 ? `${tem.slice(0, -1).join(', ')} e ${tem[tem.length - 1]}` : tem[0];
  return { acao: 'parado', texto: `Hoje tem ${lista}. Um passinho de cada vez!` };
}

/** Os dois chibizinhos no Início: acenam ao abrir o app e depois mostram como está o dia. */
export function Palquinho({ me, hoje, contas }: { me: MeResponse; hoje: string; contas: { dueDate: string }[] | undefined }) {
  const eu = useBoneco(me.user.id);
  const par = useBoneco(me.partner?.id);
  const dias = useSemanaAtual(hoje).data?.days;
  const prox = useProximos(hoje).data?.items;
  const [aceno, setAceno] = useState(!jaAcenou);
  const [toque, setToque] = useState<{ quem: string; vez: number } | null>(null);
  const temBoneco = !!(eu || par);
  useEffect(() => {
    if (!aceno || !temBoneco) return;
    jaAcenou = true;
    const t = setTimeout(() => setAceno(false), 2600);
    return () => clearTimeout(t);
  }, [aceno, temBoneco]);
  useEffect(() => {
    if (!toque) return;
    const t = setTimeout(() => setToque(null), 1500);
    return () => clearTimeout(t);
  }, [toque]);
  if (!temBoneco) return null;

  const agora = hojeSP();
  const pronto = contas && dias && prox;
  const clima = pronto
    ? climaDoDia({
        vencendo: contas.some((c) => c.dueDate < agora) ? 'atrasada' : contas.some((c) => c.dueDate === agora) ? 'hoje' : null,
        contaPerto: contas.some((c) => (Date.parse(c.dueDate) - Date.parse(agora)) / 86400000 <= 3),
        tarefas: !!dias.find((d) => d.date === hoje)?.items.some((i) => !i.done),
        compromissos: prox.some((c) => c.date === hoje && !c.done),
      })
    : { acao: 'parado' as Acao, texto: 'Que bom te ver por aqui! 💜' };
  const um = (b: typeof eu, id: string, nome: string, lado: number) =>
    b && (
      <button type="button" className="palquinho-pessoa" onClick={() => setToque({ quem: id, vez: Date.now() })} aria-label={`Dar oi para ${nome}`}>
        <Boneco {...b} largura={148} lado={par && eu ? lado : 0} semente={lado > 0 ? 1 : 0} acao={toque?.quem === id ? 'oi' : aceno ? 'aceno' : clima.acao} vez={toque?.quem === id ? toque.vez : 0} rotulo={`Chibizinho de ${nome}`} />
      </button>
    );
  return (
    <section className={`palquinho ${clima.acao === 'descanso' ? 'calmo' : ''}`} aria-label="Chibizinhos">
      <p className="balao" role="status">
        {aceno ? 'Que bom te ver por aqui! 💜' : clima.texto}
      </p>
      <div className="palquinho-chao">
        {um(eu, me.user.id, me.user.displayName, -1)}
        {me.partner && um(par, me.partner.id, me.partner.displayName, 1)}
      </div>
      <Link className="palquinho-loja" to="/perfil/chibizinho" aria-label="Vestir o chibizinho e ver a lojinha">
        👕
      </Link>
    </section>
  );
}
