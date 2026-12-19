import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { startAuthentication } from '@simplewebauthn/browser';
import { ApiError, get, post } from '../api';
import { setLocked } from '../lock';
import { biometricOnThisDevice } from '../biometric';
import { Footer } from '../components/Footer';
import { Brand } from './Login';

interface LockInfo {
  locked: boolean;
  user: { id: string; displayName: string; color: string };
  hasBiometric: boolean;
}

/** Tela de bloqueio: digital do celular ou senha. */
export function LockScreen() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const info = useQuery({ queryKey: ['lock-info'], queryFn: () => get<LockInfo>('/api/auth/lock/info'), retry: 1 });
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tried = useRef(false);

  async function unlocked() {
    setLocked(false);
    await qc.invalidateQueries();
  }

  async function biometric() {
    setBusy(true);
    setError(null);
    try {
      const options = await post('/api/auth/lock/biometric/options');
      const response = await startAuthentication({ optionsJSON: options });
      await post('/api/auth/lock/biometric/verify', response);
      await unlocked();
    } catch (e) {
      if (e instanceof ApiError) {
        setError(e.message);
        if (e.status === 401) return leave();
      } else setError('A digital não foi confirmada. Tente de novo ou use a senha.');
    } finally {
      setBusy(false);
    }
  }

  // Se tem digital cadastrada, já abre o leitor ao entrar.
  useEffect(() => {
    if (info.data?.hasBiometric && biometricOnThisDevice(info.data.user.id) && !tried.current) {
      tried.current = true;
      biometric();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info.data?.hasBiometric]);

  // Sessão expirou de vez: volta para o login.
  useEffect(() => {
    if (info.error instanceof ApiError && info.error.status === 401) leave();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info.error]);

  async function withPassword(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await post('/api/auth/lock/password', { password });
      setPassword('');
      await unlocked();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Não deu certo.');
      if (err instanceof ApiError && err.status === 401) leave();
    } finally {
      setBusy(false);
    }
  }

  async function leave() {
    await post('/api/auth/logout').catch(() => {});
    setLocked(false);
    qc.clear();
    nav('/entrar', { replace: true });
  }

  const name = info.data?.user.displayName.split(' ')[0];
  return (
    <main className="tela-login">
      <Brand subtitle={name ? `Olá, ${name}. Por segurança, confirme que é você.` : 'Por segurança, confirme que é você.'} />
      <section className="cartao">
        {error && (
          <div className="alerta erro" role="alert">
            {error}
          </div>
        )}
        {info.data?.hasBiometric && (
          <button className="botao" disabled={busy} onClick={biometric} style={{ marginBottom: 16 }}>
            👆 Usar digital
          </button>
        )}
        <form onSubmit={withPassword} noValidate>
          <div className="campo">
            <label htmlFor="senha-bloqueio">{info.data?.hasBiometric ? 'Ou digite sua senha' : 'Sua senha'}</label>
            <input
              id="senha-bloqueio"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <button className={info.data?.hasBiometric ? 'botao secundario' : 'botao'} disabled={busy || !password}>
            {busy ? 'Conferindo...' : 'Desbloquear'}
          </button>
        </form>
        {info.data && !info.data.hasBiometric && (
          <p className="dica-suave">Dica: depois de entrar, ative a digital para desbloquear o app mais rápido.</p>
        )}
        <button className="botao-link" style={{ marginTop: 12 }} onClick={leave}>
          Não é você? Sair da conta
        </button>
      </section>
      <Footer />
    </main>
  );
}
