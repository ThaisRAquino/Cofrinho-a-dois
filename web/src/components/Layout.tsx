import { NavLink, Outlet } from 'react-router-dom';
import { useOnline, useRealtime } from '../hooks';
import { useEffect, useState } from 'react';

export function Layout() {
  const online = useOnline();
  const live = useRealtime(true);
  const [toast, setToast] = useState<string | null>(null);

  // Avisos gentis vindos de outras telas (ex.: "salvo!")
  useEffect(() => {
    const h = (e: Event) => setToast((e as CustomEvent<string>).detail);
    window.addEventListener('cofrinho:toast', h);
    return () => window.removeEventListener('cofrinho:toast', h);
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  return (
    <>
      {!online && <div className="faixa-offline" role="status">Sem internet. O que você fizer será enviado quando a conexão voltar.</div>}
      <main className="app">
        <Outlet context={{ live }} />
      </main>
      <nav className="navegacao" aria-label="Menu principal">
        <NavLink to="/" end className={({ isActive }) => (isActive ? 'ativo' : '')}>
          <span className="icone" aria-hidden>🏠</span>
          Início
        </NavLink>
        <NavLink to="/perfil" className={({ isActive }) => (isActive ? 'ativo' : '')}>
          <span className="icone" aria-hidden>💜</span>
          Perfil
        </NavLink>
      </nav>
      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </>
  );
}

export function toast(msg: string) {
  window.dispatchEvent(new CustomEvent('cofrinho:toast', { detail: msg }));
}

export function Loading({ text = 'Carregando...' }: { text?: string }) {
  return (
    <div className="carregando" role="status">
      <span className="spinner" aria-hidden />
      {text}
    </div>
  );
}
