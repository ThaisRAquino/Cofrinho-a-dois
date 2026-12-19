import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Footer } from '../components/Footer';
import { ApiError, get, post } from '../api';
import { useMe } from '../hooks';
import { Loading } from '../components/Layout';
import { Brand } from './Login';

export function Invite() {
  const { token = '' } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const me = useMe();
  const info = useQuery({
    queryKey: ['invite', token],
    queryFn: () => get<{ valid: boolean; inviterName?: string }>(`/api/invites/${encodeURIComponent(token)}`),
  });
  const [form, setForm] = useState({ displayName: '', email: '', password: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [aceite, setAceite] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  if (info.isLoading || me.isLoading) return <Loading />;
  if (!info.data?.valid) {
    return (
      <div className="tela-login">
        <Brand />
        <div className="cartao">
          <h2>Esse convite não vale mais</h2>
          <p>Ele pode ter expirado (vale 7 dias) ou já ter sido usado. Peça um link novo para quem te convidou.</p>
          <Link className="botao secundario" to="/entrar">
            Ir para o login
          </Link>
        </div>
      </div>
    );
  }

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      qc.removeQueries();
      nav('/', { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Não deu certo. Tente de novo.');
    } finally {
      setBusy(false);
    }
  }

  const titulo = `${info.data.inviterName} te convidou para o Cofrinho a Dois 💜`;

  if (me.data) {
    return (
      <div className="tela-login">
        <Brand subtitle={titulo} />
        <div className="cartao">
          {error && <div className="alerta erro">{error}</div>}
          <p>Você já está entrando como {me.data.user.displayName}. Quer se conectar com {info.data.inviterName}?</p>
          <button className="botao" disabled={busy} onClick={() => run(() => post(`/api/invites/${encodeURIComponent(token)}/accept`))}>
            Aceitar convite
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="tela-login">
      <Brand subtitle={titulo} />
      <form className="cartao" onSubmit={(e: FormEvent) => (e.preventDefault(), run(() => post('/api/auth/register', { ...form, inviteToken: token, acceptTerms: aceite })))} noValidate>
        {error && (
          <div className="alerta erro" role="alert">
            {error}
          </div>
        )}
        <div className="campo">
          <label htmlFor="nome">Seu nome</label>
          <input id="nome" type="text" autoComplete="given-name" value={form.displayName} onChange={set('displayName')} />
        </div>
        <div className="campo">
          <label htmlFor="email">E-mail</label>
          <input id="email" type="email" autoComplete="email" inputMode="email" value={form.email} onChange={set('email')} />
        </div>
        <div className="campo">
          <label htmlFor="senha">Crie uma senha</label>
          <input id="senha" type="password" autoComplete="new-password" value={form.password} onChange={set('password')} />
          <span className="dica">Pelo menos 10 caracteres.</span>
        </div>
        <label className="aceite">
          <input type="checkbox" checked={aceite} onChange={(e) => setAceite(e.target.checked)} />
          <span>
            Li e aceito os <Link to="/termos" target="_blank">Termos de uso</Link> e a{' '}
            <Link to="/privacidade" target="_blank">Política de privacidade</Link> (LGPD).
          </span>
        </label>
        <button className="botao" disabled={busy || !aceite}>
          {busy ? 'Criando...' : 'Criar conta e entrar'}
        </button>
        <div style={{ textAlign: 'center', marginTop: 12 }}>
          <Link to="/entrar" state={{ from: `/convite/${token}` }}>
            Já tenho conta
          </Link>
        </div>
      </form>
      <Footer />
    </div>
  );
}
