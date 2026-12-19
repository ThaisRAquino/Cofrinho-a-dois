import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Footer } from '../components/Footer';
import { ApiError, post } from '../api';
import { Brand } from './Login';

export function Forgot() {
  const [email, setEmail] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await post<{ message: string }>('/api/auth/forgot', { email });
      setDone(r.message);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Não deu certo. Tente de novo.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="tela-login">
      <Brand subtitle="Vamos criar uma senha nova" />
      <form className="cartao" onSubmit={submit} noValidate>
        {done ? (
          <div className="alerta ok" role="status">
            {done} Confira também a caixa de spam.
          </div>
        ) : (
          <>
            {error && <div className="alerta erro">{error}</div>}
            <div className="campo">
              <label htmlFor="email">Seu e-mail</label>
              <input id="email" type="email" inputMode="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <button className="botao" disabled={busy}>
              {busy ? 'Enviando...' : 'Enviar link'}
            </button>
          </>
        )}
        <div style={{ textAlign: 'center', marginTop: 12 }}>
          <Link to="/entrar">Voltar para o login</Link>
        </div>
      </form>
      <Footer />
    </div>
  );
}

export function ResetPassword() {
  const [params] = useSearchParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await post('/api/auth/reset', { token: params.get('token') ?? '', password });
      qc.removeQueries();
      nav('/', { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Não deu certo. Tente de novo.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="tela-login">
      <Brand subtitle="Escolha sua senha nova" />
      <form className="cartao" onSubmit={submit} noValidate>
        {error && <div className="alerta erro">{error}</div>}
        <div className="campo">
          <label htmlFor="senha">Senha nova</label>
          <input id="senha" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <span className="dica">Pelo menos 10 caracteres. Os outros aparelhos serão desconectados.</span>
        </div>
        <button className="botao" disabled={busy}>
          {busy ? 'Salvando...' : 'Salvar senha e entrar'}
        </button>
      </form>
      <Footer />
    </div>
  );
}
