import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { del, get, patch, post } from '../api';
import { useMe } from '../hooks';
import { Loading } from '../components/Layout';
import { Cabecalho, Campo, Dono, Erro, Folha, Interruptor, QuemVe, useAcao, Vazio } from '../ui';

interface Reminder {
  id: string;
  title: string;
  message: string | null;
  days: number[];
  hour: number;
  shared: boolean;
  active: boolean;
  ownerId: string;
  version: number;
}
const KEYS = [['reminders']];

const diasTexto = (d: number[]) => (d.length === 1 ? `Todo dia ${d[0]}` : `Todo dia ${d.slice(0, -1).join(', ')} e ${d[d.length - 1]}`);

export function Reminders() {
  const me = useMe().data!;
  const q = useQuery({ queryKey: ['reminders'], queryFn: () => get<{ items: Reminder[] }>('/api/reminders') });
  const [form, setForm] = useState<Reminder | 'novo' | null>(null);
  const { busy, run } = useAcao();
  return (
    <>
      <Cabecalho
        titulo="Lembretes"
        sub="Avisos no celular nos dias que vocês escolherem"
        acao={
          <button type="button" className="botao pequeno" onClick={() => setForm('novo')}>
            + Novo
          </button>
        }
      />
      {q.isLoading && <Loading />}
      {q.data?.items.length === 0 && (
        <Vazio icone="⏰">
          Nenhum lembrete. Exemplo: todo dia 5 e 20, "Separar o valor da meta". O aviso chega no celular no horário escolhido.
          <br />
          <button type="button" className="botao secundario" style={{ marginTop: 12 }} onClick={() => setForm('novo')}>
            Criar lembrete
          </button>
        </Vazio>
      )}
      <ul className="itens">
        {q.data?.items.map((r) => (
          <li key={r.id} className="cartao" style={{ marginBottom: 0 }}>
            <div className="titulo-cartao">
              <h2>⏰ {r.title}</h2>
              <Dono me={me} id={r.ownerId} shared={r.shared} />
            </div>
            <p style={{ margin: '0 0 8px' }}>
              {diasTexto(r.days)}, às {r.hour}h
              {r.message && (
                <>
                  <br />
                  <small className="dica-suave">{r.message}</small>
                </>
              )}
            </p>
            <Interruptor checked={r.active} disabled={busy} onChange={(v) => run(() => patch(`/api/reminders/${r.id}`, { active: v, version: r.version }), { ok: v ? 'Lembrete ligado.' : 'Lembrete pausado.', keys: KEYS })}>
              {r.active ? 'Ligado' : 'Pausado'}
            </Interruptor>
            <button type="button" className="botao secundario" onClick={() => setForm(r)}>
              Editar
            </button>
          </li>
        ))}
      </ul>
      {form && <FormLembrete r={form === 'novo' ? null : form} onClose={() => setForm(null)} />}
    </>
  );
}

function FormLembrete({ r, onClose }: { r: Reminder | null; onClose: () => void }) {
  const me = useMe().data!;
  const { busy, erro, setErro, run } = useAcao();
  const [titulo, setTitulo] = useState(r?.title ?? 'Guardar dinheiro');
  const [msg, setMsg] = useState(r?.message ?? '');
  const [dias, setDias] = useState<number[]>(r?.days ?? [5, 20]);
  const [hora, setHora] = useState(r?.hour ?? 9);
  const [shared, setShared] = useState(r?.shared ?? !!me.partner);
  const dono = !r || r.ownerId === me.user.id;

  const alterna = (d: number) => setDias((x) => (x.includes(d) ? x.filter((y) => y !== d) : [...x, d].sort((a, b) => a - b)));

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (!titulo.trim()) return setErro('Escreva o lembrete.');
    if (!dias.length) return setErro('Escolha pelo menos um dia.');
    const body = { title: titulo, message: msg.trim() || null, days: dias, hour: hora, shared };
    const ok = r
      ? await run(() => patch(`/api/reminders/${r.id}`, { ...body, version: r.version }), { ok: 'Lembrete salvo.', keys: KEYS })
      : await run(() => post('/api/reminders', body), { ok: 'Lembrete criado.', keys: KEYS });
    if (ok) onClose();
  }

  return (
    <Folha titulo={r ? 'Editar lembrete' : 'Novo lembrete'} onClose={onClose}>
      <form onSubmit={salvar} noValidate>
        <Campo id="t" label="Lembrete">
          <input id="t" type="text" maxLength={80} value={titulo} onChange={(e) => setTitulo(e.target.value)} />
        </Campo>
        <Campo id="m" label="Mensagem (opcional)">
          <input id="m" type="text" maxLength={200} value={msg} placeholder="Ex.: Separar R$ 200 para a meta da viagem." onChange={(e) => setMsg(e.target.value)} />
        </Campo>
        <div className="campo">
          <span className="rotulo">Dias do mês</span>
          <div className="dias" role="group" aria-label="Dias do mês">
            {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
              <button key={d} type="button" aria-pressed={dias.includes(d)} onClick={() => alterna(d)}>
                {d}
              </button>
            ))}
          </div>
          <span className="dica">Dias 29, 30 e 31 caem no último dia nos meses mais curtos.</span>
        </div>
        <Campo id="h" label="Horário">
          <select id="h" value={hora} onChange={(e) => setHora(Number(e.target.value))}>
            {Array.from({ length: 17 }, (_, i) => i + 6).map((h) => (
              <option key={h} value={h}>
                {h}h
              </option>
            ))}
          </select>
        </Campo>
        <QuemVe me={me} shared={shared} onChange={setShared} disabled={!dono} />
        {me.partner && <p className="dica-suave">{shared ? 'Os dois recebem o aviso.' : 'Só você recebe o aviso.'}</p>}
        <Erro msg={erro} />
        <button type="submit" className="botao" disabled={busy}>
          {busy ? 'Salvando...' : 'Salvar lembrete'}
        </button>
        {r && dono && (
          <button
            type="button"
            className="botao perigo"
            style={{ marginTop: 10 }}
            disabled={busy}
            onClick={async () => {
              if (!confirm('Apagar este lembrete?')) return;
              if (await run(() => del(`/api/reminders/${r.id}`), { ok: 'Lembrete apagado.', keys: KEYS })) onClose();
            }}
          >
            Apagar lembrete
          </button>
        )}
      </form>
    </Folha>
  );
}
