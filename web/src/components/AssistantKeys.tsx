import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { del, get, post } from '../api';
import { Campo, Erro, useAcao } from '../ui';

interface Key {
  id: string;
  name: string;
  hint: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}
const KEYS = [['assistant-keys']];
const data = (iso: string) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

/** Chaves para o assistente (ex.: Alan) lançar gastos e consultar o resumo. */
export function AssistantKeys() {
  const q = useQuery({ queryKey: ['assistant-keys'], queryFn: () => get<{ items: Key[] }>('/api/assistant/keys') });
  const { busy, erro, setErro, run } = useAcao();
  const [criando, setCriando] = useState(false);
  const [nome, setNome] = useState('Alan');
  const [senha, setSenha] = useState('');
  const [nova, setNova] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);
  const ativas = q.data?.items.filter((k) => !k.revokedAt) ?? [];

  async function criar(e: React.FormEvent) {
    e.preventDefault();
    if (!senha) return setErro('Digite sua senha para confirmar.');
    const r = await run(() => post<{ key: string }>('/api/assistant/keys', { name: nome, password: senha }), { keys: KEYS });
    setSenha('');
    if (r) {
      setNova(r.key);
      setCriando(false);
    }
  }

  return (
    <section className="cartao" aria-labelledby="t-assist">
      <h2 id="t-assist">🤖 Assistente</h2>
      <p className="dica-suave" style={{ marginTop: 0 }}>
        Permite que um assistente (ex.: Alan) consulte o resumo do mês, lance gastos e entradas e cuide da agenda, das tarefas e da lista de compras por você. Ele não consegue apagar nada nem mexer em senha, login ou backup. Você pode revogar a qualquer momento.
      </p>

      {nova && (
        <div className="alerta ok">
          <b>Chave criada. Copie agora: ela não aparece de novo.</b>
          <div className="chave-mostrada" style={{ margin: '8px 0' }}>
            {nova}
          </div>
          <button
            type="button"
            className="botao secundario"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(nova);
                setCopiado(true);
              } catch {
                setCopiado(false);
              }
            }}
          >
            {copiado ? 'Copiada ✓' : 'Copiar chave'}
          </button>
          <p style={{ marginBottom: 0, fontSize: 14 }}>
            Cole só na configuração segura do assistente. Não envie em conversas, e-mail ou grupos. Se vazar, revogue aqui e crie outra.
          </p>
          <button type="button" className="botao texto" onClick={() => setNova(null)}>
            Já guardei, esconder
          </button>
        </div>
      )}

      {ativas.length > 0 && (
        <ul className="lista">
          {ativas.map((k) => (
            <li key={k.id}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <b>{k.name}</b>
                <div className="quando">
                  {k.hint} · criada {data(k.createdAt)}
                  {k.lastUsedAt ? ` · último uso ${data(k.lastUsedAt)}` : ' · ainda não usada'}
                </div>
              </div>
              <button
                type="button"
                className="botao texto"
                style={{ color: 'var(--erro)' }}
                disabled={busy}
                onClick={() => confirm(`Revogar a chave "${k.name}"? O assistente perde o acesso na hora.`) && run(() => del(`/api/assistant/keys/${k.id}`), { ok: 'Chave revogada.', keys: KEYS })}
              >
                Revogar
              </button>
            </li>
          ))}
        </ul>
      )}

      {criando ? (
        <form onSubmit={criar} noValidate>
          <Campo id="kn" label="Nome do assistente">
            <input id="kn" type="text" maxLength={40} value={nome} onChange={(e) => setNome(e.target.value)} />
          </Campo>
          <Campo id="kp" label="Sua senha (para confirmar)">
            <input id="kp" type="password" autoComplete="current-password" value={senha} onChange={(e) => setSenha(e.target.value)} />
          </Campo>
          <Erro msg={erro} />
          <div className="linha-botoes">
            <button type="button" className="botao secundario" onClick={() => setCriando(false)}>
              Cancelar
            </button>
            <button type="submit" className="botao" disabled={busy}>
              Criar chave
            </button>
          </div>
        </form>
      ) : (
        <button type="button" className="botao secundario" onClick={() => setCriando(true)}>
          {ativas.length ? 'Criar outra chave' : 'Conectar assistente'}
        </button>
      )}
      <p className="quando" style={{ marginBottom: 0 }}>
        Ao criar uma chave, você recebe um aviso de segurança no celular e por e-mail.
      </p>
    </section>
  );
}
