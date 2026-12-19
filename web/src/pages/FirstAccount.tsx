import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Footer } from '../components/Footer';
import { ApiError, post } from '../api';
import { Brand } from './Login';

export function FirstAccount() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const [form, setForm] = useState({ displayName: '', email: '', password: '', setupCode: '' });
  const [error, setError] = useState<string | null>(null);
  const [aceite, setAceite] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await post('/api/auth/register', { ...form, acceptTerms: aceite });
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
      <Brand subtitle="Vamos criar a primeira conta" />
      <form className="cartao" onSubmit={submit} noValidate>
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
          <label htmlFor="senha">Senha</label>
          <input id="senha" type="password" autoComplete="new-password" value={form.password} onChange={set('password')} />
          <span className="dica">Pelo menos 10 caracteres. Uma frase curta é ótima.</span>
        </div>
        <div className="campo">
          <label htmlFor="codigo">Código de criação</label>
          <input id="codigo" type="password" autoComplete="off" value={form.setupCode} onChange={set('setupCode')} />
          <span className="dica">É o código secreto configurado na publicação. Só serve para a primeira conta.</span>
        </div>
        <label className="aceite">
          <input type="checkbox" checked={aceite} onChange={(e) => setAceite(e.target.checked)} />
          <span>
            Li e aceito os <Link to="/termos" target="_blank">Termos de uso</Link> e a{' '}
            <Link to="/privacidade" target="_blank">Política de privacidade</Link> (LGPD).
          </span>
        </label>
        <button className="botao" disabled={busy || !aceite}>
          {busy ? 'Criando...' : 'Criar minha conta'}
        </button>
      </form>
      <Footer />
    </div>
  );
}
