import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Footer } from '../components/Footer';
import { ApiError, get, post } from '../api';
import { useDraft } from '../hooks';

export function Brand({ subtitle }: { subtitle?: string }) {
  return (
    <div className="marca">
      <img src="/icons/icon-192.png" alt="" />
      <h1>Cofrinho a Dois</h1>
      {subtitle && <p>{subtitle}</p>}
    </div>
  );
}

export function Login() {
  const nav = useNavigate();
  const loc = useLocation() as { state?: { from?: string } };
  const qc = useQueryClient();
  const [email, setEmail] = useDraft('login-email', '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const setup = useQuery({ queryKey: ['setup-status'], queryFn: () => get<{ needsSetup: boolean }>('/api/setup-status') });

  useEffect(() => {
    if (setup.data?.needsSetup) nav('/primeiro-acesso', { replace: true });
  }, [setup.data, nav]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await post('/api/auth/login', { email, password });
      qc.removeQueries();
      nav(loc.state?.from ?? '/', { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Não deu certo. Tente de novo.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="tela-login">
      <Brand subtitle="Nosso dinheiro, juntinhos 💜" />
      <form className="cartao" onSubmit={submit} noValidate>
        {error && (
          <div className="alerta erro" role="alert">
            {error}
          </div>
        )}
        <div className="campo">
          <label htmlFor="email">E-mail</label>
          <input id="email" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </div>
        <div className="campo">
          <label htmlFor="senha">Senha</label>
          <input id="senha" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </div>
        <button className="botao" disabled={busy}>
          {busy ? 'Entrando...' : 'Entrar'}
        </button>
        <div style={{ textAlign: 'center', marginTop: 12 }}>
          <Link to="/esqueci-senha">Esqueci minha senha</Link>
        </div>
      </form>
      <Footer />
    </div>
  );
}
