import { useEffect, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ApiError, del, get, post, type Person } from '../api';
import { useMe } from '../hooks';
import { InstallApp } from '../components/InstallApp';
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

      {me.partner && (
        <section className="cartao suave">
          Você e <b style={{ color: me.partner.color }}>{me.partner.displayName}</b> estão conectados. O que um fizer aparece na hora no celular do outro.
        </section>
      )}

      <InstallApp compact />

      <div className="modulos">
        {[
          ['🪙', 'Metas', 'Desafio dos quadradinhos'],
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
