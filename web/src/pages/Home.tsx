import { useEffect, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ApiError, del, get, post, type Person } from '../api';
import { useMe } from '../hooks';
import { Avatar } from '../components/Avatar';
import { toast } from '../components/Layout';

const ACOES: Record<string, string> = {
  'account.created': 'criou a conta',
  'couple.joined': 'entrou no cofrinho do casal',
  'profile.updated': 'atualizou o perfil',
  'profile.avatar': 'trocou a foto',
  'invite.created': 'gerou um convite',
  'password.changed': 'trocou a senha',
  'password.reset': 'criou uma senha nova',
  'backup.run': 'fez um backup',
  'backup.restore_test': 'testou a restauração do backup',
};

function quando(iso: string) {
  return new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}

function InviteCard() {
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null);
  const [busy, setBusy] = useState(false);
  async function gerar() {
    setBusy(true);
    try {
      setLink(await post('/api/couple/invites'));
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'Não consegui gerar o convite.');
    } finally {
      setBusy(false);
    }
  }
  async function compartilhar() {
    if (!link) return;
    const texto = `Vem cuidar do nosso dinheiro comigo no Cofrinho a Dois 💜 ${link.url}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Cofrinho a Dois', text: texto });
        return;
      } catch {
        /* cancelou */
      }
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(texto)}`, '_blank', 'noopener');
  }
  async function copiar() {
    if (!link) return;
    await navigator.clipboard?.writeText(link.url);
    toast('Link copiado!');
  }
  return (
    <section className="cartao suave" aria-labelledby="convite-titulo">
      <h2 id="convite-titulo">Convide seu amor 💌</h2>
      <p style={{ marginTop: 0 }}>Gere um link e mande para a outra pessoa criar a conta dela. O link vale 7 dias e só pode ser usado uma vez.</p>
      {link ? (
        <>
          <input type="text" readOnly value={link.url} aria-label="Link do convite" onFocus={(e) => e.target.select()} style={{ marginBottom: 10 }} />
          <div className="linha-botoes">
            <button className="botao" onClick={compartilhar}>
              Enviar
            </button>
            <button className="botao secundario" onClick={copiar}>
              Copiar
            </button>
          </div>
          <button
            className="botao texto"
            style={{ marginTop: 6 }}
            onClick={async () => {
              await del('/api/couple/invites');
              setLink(null);
              toast('Convite cancelado.');
            }}
          >
            Cancelar convite
          </button>
        </>
      ) : (
        <button className="botao" onClick={gerar} disabled={busy}>
          {busy ? 'Gerando...' : 'Gerar link de convite'}
        </button>
      )}
    </section>
  );
}

function InstallHint() {
  const [evt, setEvt] = useState<any>(null);
  const [standalone] = useState(() => window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone);
  useEffect(() => {
    const h = (e: Event) => {
      e.preventDefault();
      setEvt(e);
    };
    window.addEventListener('beforeinstallprompt', h);
    return () => window.removeEventListener('beforeinstallprompt', h);
  }, []);
  if (standalone) return null;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  if (!evt && !ios) return null;
  return (
    <section className="cartao" aria-label="Instalar o aplicativo">
      <h2>📲 Coloque na tela inicial</h2>
      {evt ? (
        <button className="botao" onClick={() => evt.prompt()}>
          Instalar o Cofrinho
        </button>
      ) : (
        <p style={{ margin: 0 }}>
          No iPhone: toque em <b>Compartilhar</b> (o quadrado com a setinha) e depois em <b>Adicionar à Tela de Início</b>.
        </p>
      )}
    </section>
  );
}

export function Home() {
  const me = useMe().data!;
  const { live } = useOutletContext<{ live: boolean }>();
  const activity = useQuery({ queryKey: ['activity'], queryFn: () => get<{ items: any[] }>('/api/activity?limit=15') });
  const people: Record<string, Person> = { [me.user.id]: me.user, ...(me.partner ? { [me.partner.id]: me.partner } : {}) };

  return (
    <>
      <header className="topo">
        <div>
          <div className="ola">Oi,</div>
          <div className="nome">{me.user.displayName} 💜</div>
          <span className={`vivo ${live ? 'on' : ''}`} aria-live="polite">
            <span className="ponto" aria-hidden />
            {live ? 'Sincronizado ao vivo' : 'Conectando...'}
          </span>
        </div>
        <div className="dupla">
          <Avatar person={me.user} size={56} />
          {me.partner && <Avatar person={me.partner} size={56} />}
        </div>
      </header>

      {!me.partner && <InviteCard />}
      {me.partner && (
        <section className="cartao suave">
          Você e <b style={{ color: me.partner.color }}>{me.partner.displayName}</b> estão conectados. O que um fizer aparece na hora no celular do outro.
        </section>
      )}

      <InstallHint />

      <div className="modulos">
        {[
          ['🟪', 'Metas', 'Desafio dos quadradinhos'],
          ['🧾', 'Contas do mês', 'Fixas e comprovantes'],
          ['💳', 'Parcelas', 'Mapa dos cartões'],
          ['🛒', 'Gastos', 'Com foto da notinha'],
        ].map(([e, t, s]) => (
          <div className="modulo" key={t} aria-disabled>
            <span className="emoji" aria-hidden>
              {e}
            </span>
            <span className="titulo">{t}</span>
            <span className="sub">{s}</span>
            <span className="etiqueta">em breve</span>
          </div>
        ))}
      </div>

      <section className="cartao" aria-labelledby="hist">
        <h2 id="hist">Últimas novidades</h2>
        {activity.isLoading && <p className="quando">Carregando...</p>}
        <ul className="lista">
          {activity.data?.items.map((i) => {
            const p = i.userId ? people[i.userId] : null;
            return (
              <li key={i.id}>
                {p ? <Avatar person={p} size={36} /> : <span aria-hidden>🤖</span>}
                <div>
                  <div>
                    <b>{i.actorKind === 'assistant' ? 'Assistente' : (p?.displayName ?? 'Alguém')}</b> {ACOES[i.action] ?? i.action}
                  </div>
                  <div className="quando">{quando(i.createdAt)}</div>
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}
