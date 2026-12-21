import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { get, put } from '../api';
import { Loading } from '../components/Layout';
import { currentSubscription, enablePush, pushSupported } from '../push';
import { Campo, Erro, Escolha, Folha, Interruptor, useAcao } from '../ui';

type Por = 'celular' | 'email' | 'ambos';
interface Escolhas {
  choreHours: number[];
  quietFrom: number;
  quietTo: number;
  morningHour: number | null;
  morningBy: Por;
  /** O sistema já consegue mandar e-mail? */
  emailReady: boolean;
}

const KEY = ['notify-settings'];
const PADRAO = [9, 14, 20];
const HORAS = Array.from({ length: 24 }, (_, i) => i);
const textoHoras = (h: number[]) => (h.length === 1 ? `${h[0]}h` : `${h.slice(0, -1).map((x) => `${x}h`).join(', ')} e ${h[h.length - 1]}h`);
/** Está no silêncio? (início igual ao fim = sem silêncio) */
const calado = (de: number, ate: number, h: number) => de !== ate && (de < ate ? h >= de && h < ate : h >= de || h < ate);

const useEscolhas = () => useQuery({ queryKey: KEY, queryFn: () => get<Escolhas>('/api/notify/settings') });

/** Linha com os horários dos avisos das tarefas; tocar abre a janela para mudar. */
export function AvisosTarefas() {
  const q = useEscolhas();
  const [aberto, setAberto] = useState(false);
  if (!q.data) return null;
  const horas = q.data.choreHours;
  return (
    <>
      <button type="button" className="linha-avisos" onClick={() => setAberto(true)}>
        <span>{horas.length ? `🔔 Avisos às ${textoHoras(horas)}, até ficar tudo feito` : '🔕 Avisos das tarefas desligados'}</span>
        <u>mudar</u>
      </button>
      {aberto && <FolhaAvisos onClose={() => setAberto(false)} />}
    </>
  );
}

export function FolhaAvisos({ onClose }: { onClose: () => void }) {
  const q = useEscolhas();
  return (
    <Folha titulo="Meus avisos" onClose={onClose}>
      {q.data ? <Formulario inicial={q.data} onClose={onClose} /> : q.isError ? <Erro msg="Não consegui carregar. Confira sua internet." /> : <Loading />}
    </Folha>
  );
}

function Formulario({ inicial, onClose }: { inicial: Escolhas; onClose: () => void }) {
  const { busy, erro, setErro, run } = useAcao();
  const [tarefas, setTarefas] = useState(inicial.choreHours.length > 0);
  const [horas, setHoras] = useState(inicial.choreHours.length ? inicial.choreHours : PADRAO);
  const [de, setDe] = useState(inicial.quietFrom);
  const [ate, setAte] = useState(inicial.quietTo);
  const [resumo, setResumo] = useState(inicial.morningHour !== null);
  const [manha, setManha] = useState(inicial.morningHour ?? 8);
  const [por, setPor] = useState<Por>(inicial.morningBy);
  const [aparelho, setAparelho] = useState<boolean | null>(null);
  useEffect(() => {
    if (pushSupported()) currentSubscription().then((s) => setAparelho(!!s && Notification.permission === 'granted'), () => {});
  }, []);
  const alterna = (h: number) => setHoras((x) => (x.includes(h) ? x.filter((y) => y !== h) : [...x, h].sort((a, b) => a - b)));
  const livres = HORAS.filter((h) => !calado(de, ate, h));
  const escolhidas = horas.filter((h) => livres.includes(h)); // o que caiu no silêncio sai

  async function salvar() {
    if (tarefas && !escolhidas.length) return setErro('Escolha pelo menos um horário para as tarefas.');
    if (tarefas && escolhidas.length > 6) return setErro('Escolha no máximo 6 horários para as tarefas.');
    if (resumo && por !== 'email' && calado(de, ate, manha)) return setErro('O resumo da manhã está dentro do silêncio. Mude um dos dois.');
    const body = { choreHours: tarefas ? escolhidas : [], quietFrom: de, quietTo: ate, morningHour: resumo ? manha : null, morningBy: inicial.emailReady ? por : 'celular' };
    if (await run(() => put('/api/notify/settings', body), { ok: 'Avisos salvos.', keys: [KEY] })) onClose();
  }
  async function ligarAparelho() {
    const r = await run(() => enablePush());
    if (r === 'ok') setAparelho(true);
    else if (r) setErro('A permissão foi negada. Libere as notificações deste site nas configurações do celular.');
  }
  const seletor = (id: string, valor: number, muda: (h: number) => void, opcoes = HORAS) => (
    <select id={id} value={valor} onChange={(e) => muda(Number(e.target.value))}>
      {opcoes.map((h) => (
        <option key={h} value={h}>
          {h}h
        </option>
      ))}
    </select>
  );

  return (
    <>
      {aparelho === false && (
        <div className="alerta info">
          As notificações estão desligadas neste aparelho.
          <button type="button" className="botao-link" disabled={busy} onClick={ligarAparelho}>
            Ligar agora
          </button>
        </div>
      )}
      <Interruptor checked={tarefas} onChange={setTarefas}>
        🧹 Tarefas da casa
      </Interruptor>
      {tarefas && (
        <div className="campo">
          <span className="dica">Chega um aviso só, com o que ainda falta para você. Fez tudo, para de avisar.</span>
          <div className="dias horas" role="group" aria-label="Horários das tarefas">
            {livres.map((h) => (
              <button key={h} type="button" aria-pressed={horas.includes(h)} onClick={() => alterna(h)}>
                {h}h
              </button>
            ))}
          </div>
        </div>
      )}
      <Interruptor checked={resumo} onChange={setResumo}>
        ☀️ Resumo da manhã
      </Interruptor>
      {resumo && (
        <>
          <Campo id="manha" label="Que horas" dica="Os compromissos de hoje e as contas que vencem hoje ou amanhã. Em dia sem nada, não chega.">
            {seletor('manha', manha, setManha, [5, 6, 7, 8, 9, 10, 11])}
          </Campo>
          {inicial.emailReady && (
            <div className="campo">
              <span className="rotulo">Por onde</span>
              <Escolha
                label="Por onde"
                value={por}
                onChange={setPor}
                options={[
                  ['celular', '📱 Celular'],
                  ['email', '✉️ E-mail'],
                  ['ambos', 'Os dois'],
                ]}
              />
            </div>
          )}
        </>
      )}
      <h3 className="grupo-titulo" style={{ margin: '18px 0 6px' }}>
        🌙 Silêncio
      </h3>
      <div className="duas-colunas">
        <Campo id="de" label="Das">
          {seletor('de', de, setDe)}
        </Campo>
        <Campo id="ate" label="Até">
          {seletor('ate', ate, setAte)}
        </Campo>
      </div>
      <p className="dica-hora">
        {de === ate
          ? 'Horários iguais: sem silêncio.'
          : 'Nada toca nesse horário. Lembrete de compromisso que cairia nele chega antes. Só passam os lembretes que você marcou com hora e os de segurança.'}
      </p>
      <p className="dica-hora" style={{ marginTop: 0 }}>
        O lembrete de cada compromisso se escolhe dentro dele, na Agenda.
      </p>
      <Erro msg={erro} />
      <button type="button" className="botao" disabled={busy} onClick={salvar}>
        {busy ? 'Salvando...' : 'Salvar'}
      </button>
    </>
  );
}
