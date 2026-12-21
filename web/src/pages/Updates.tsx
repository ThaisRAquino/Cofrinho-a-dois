import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { get, type Person } from '../api';
import { useMe } from '../hooks';
import { Avatar } from '../components/Avatar';
import { Loading } from '../components/Layout';
import { brl, Cabecalho, Vazio } from '../ui';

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
  'income.owner': 'passou entradas para o outro',
  'bill.created': 'cadastrou a conta',
  'bill.updated': 'alterou a conta',
  'bill.archived': 'excluiu a conta',
  'bill.paid': 'pagou a conta',
  'bill.unpaid': 'desfez o pagamento de',
  'bill.month_amount': 'mudou o valor do mês de',
  'attachment.added': 'anexou um comprovante',
  'attachment.removed': 'removeu um comprovante',
  'goal.created': 'criou a meta',
  'goal.updated': 'alterou a meta',
  'goal.archived': 'arquivou a meta',
  'goal.marked': 'marcou um quadradinho em',
  'goal.unmarked': 'desmarcou um quadradinho em',
  'goal.commented': 'comentou na meta',
  'card.created': 'cadastrou o cartão',
  'card.updated': 'alterou o cartão',
  'card.archived': 'arquivou o cartão',
  'invoice.paid': 'pagou a fatura do',
  'invoice.unpaid': 'desfez o pagamento da fatura do',
  'purchase.created': 'lançou a compra parcelada',
  'purchase.updated': 'alterou a compra',
  'purchase.deleted': 'excluiu a compra',
  'expense.created': 'lançou o gasto',
  'expense.updated': 'alterou o gasto',
  'expense.deleted': 'excluiu o gasto',
  'income.created': 'lançou a entrada',
  'income.updated': 'alterou a entrada',
  'income.deleted': 'excluiu a entrada',
  'event.created': 'marcou o compromisso',
  'event.updated': 'alterou o compromisso',
  'event.deleted': 'apagou o compromisso',
  'event.done': 'concluiu o compromisso',
  'event.undone': 'reabriu o compromisso',
  'shopping.finished': 'concluiu a compra',
  'shopping.added': 'pôs na lista de compras',
  'shopping.updated': 'alterou na lista de compras',
  'shopping.bought': 'riscou da lista de compras',
  'shopping.unbought': 'devolveu para a lista de compras',
  'chore.created': 'criou a tarefa',
  'chore.updated': 'alterou a tarefa',
  'chore.paused': 'pausou a tarefa',
  'chore.resumed': 'retomou a tarefa',
  'chore.deleted': 'apagou a tarefa',
  'chore.done': 'fez a tarefa',
  'chore.undone': 'desmarcou a tarefa',
  'assistant.key_created': 'criou uma chave do assistente',
  'assistant.key_revoked': 'revogou uma chave do assistente',
};

function quando(iso: string) {
  return new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}

interface Item {
  id: number;
  userId: string | null;
  actorKind: string;
  action: string;
  data: any;
  createdAt: string;
}

/** Histórico do que foi feito no sistema (fica no Perfil, fora da tela inicial). */
export function Updates() {
  const me = useMe().data!;
  const people: Record<string, Person> = { [me.user.id]: me.user, ...(me.partner ? { [me.partner.id]: me.partner } : {}) };
  const [filtro, setFiltro] = useState<'todas' | 'assistant'>('todas');
  const q = useInfiniteQuery({
    queryKey: ['activity', filtro],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => get<{ items: Item[] }>(`/api/activity?limit=30${filtro === 'assistant' ? '&actor=assistant' : ''}${pageParam ? `&before=${pageParam}` : ''}`),
    getNextPageParam: (last) => (last.items.length === 30 ? last.items[last.items.length - 1].id : undefined),
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <>
      <p>
        <Link to="/perfil" className="botao-link" style={{ width: 'auto', display: 'inline-block', padding: 0 }}>
          ‹ Voltar ao perfil
        </Link>
      </p>
      <Cabecalho titulo="Atualizações" sub="Tudo o que foi feito no sistema, do mais novo para o mais antigo" />
      <div className="abas" role="tablist">
        <button type="button" role="tab" aria-selected={filtro === 'todas'} onClick={() => setFiltro('todas')}>
          Tudo
        </button>
        <button type="button" role="tab" aria-selected={filtro === 'assistant'} onClick={() => setFiltro('assistant')}>
          🤖 Só do assistente
        </button>
      </div>
      {filtro === 'assistant' && <p className="dica-suave">Tudo o que o assistente cadastrou ou alterou. Para desfazer, abra o item na tela dele e edite ou exclua.</p>}
      {q.isLoading && <Loading />}
      {!q.isLoading && items.length === 0 && <Vazio icone="🕓">Nada por aqui ainda.</Vazio>}
      {items.length > 0 && (
        <section className="cartao">
          <ul className="lista">
            {items.map((i) => {
              const p = i.userId ? people[i.userId] : null;
              const nome = i.data?.name ? ` ${i.data.name}` : '';
              const valor = typeof i.data?.amountCents === 'number' ? ` · ${brl(i.data.amountCents)}` : '';
              return (
                <li key={i.id}>
                  {i.actorKind === 'assistant' ? <span aria-hidden style={{ fontSize: 28 }}>🤖</span> : p ? <Avatar person={p} size={36} /> : <span aria-hidden>•</span>}
                  <div>
                    <div>
                      <b>{i.actorKind === 'assistant' ? 'Assistente' : (p?.displayName ?? 'Alguém')}</b> {ACOES[i.action] ?? 'fez uma alteração'}
                      {nome}
                      {valor}
                    </div>
                    <div className="quando">{quando(i.createdAt)}</div>
                  </div>
                </li>
              );
            })}
          </ul>
          {q.hasNextPage && (
            <button type="button" className="botao secundario" disabled={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>
              {q.isFetchingNextPage ? 'Carregando...' : 'Ver mais antigas'}
            </button>
          )}
        </section>
      )}
    </>
  );
}
