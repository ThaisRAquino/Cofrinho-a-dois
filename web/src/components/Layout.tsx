import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useOnline, useRealtime } from '../hooks';
import { useEffect, useState } from 'react';
import { Footer } from './Footer';
import { Welcome } from './Welcome';
import { get } from '../api';

export function Layout() {
  const online = useOnline();
  const live = useRealtime(true);
  const location = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname]);
  const [toast, setToast] = useState<string | null>(null);

  // Enquanto a pessoa está mexendo no app, avisa o servidor (senão ele bloqueia depois de alguns minutos parado).
  useEffect(() => {
    let last = Date.now();
    const mark = () => (last = Date.now());
    const evs = ['pointerdown', 'keydown', 'scroll', 'touchstart'];
    evs.forEach((e) => window.addEventListener(e, mark, { passive: true }));
    const t = window.setInterval(() => {
      if (document.visibilityState === 'visible' && Date.now() - last < 60_000) get('/api/auth/ping').catch(() => {});
    }, 60_000);
    return () => {
      evs.forEach((e) => window.removeEventListener(e, mark));
      clearInterval(t);
    };
  }, []);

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
        <Footer />
      </main>
      <Welcome />
      <nav className="navegacao" aria-label="Menu principal">
        <NavLink to="/" end className={({ isActive }) => (isActive ? 'ativo' : '')}>
          <span className="icone" aria-hidden>🏠</span>
          Início
        </NavLink>
        <NavLink to="/contas" className={({ isActive }) => (isActive ? 'ativo' : '')}>
          <span className="icone" aria-hidden>🧾</span>
          Contas
        </NavLink>
        <NavLink to="/parcelas" className={({ isActive }) => (isActive ? 'ativo' : '')}>
          <span className="icone" aria-hidden>💳</span>
          Parcelas
        </NavLink>
        <NavLink to="/gastos" className={({ isActive }) => (isActive || location.pathname === '/entradas' || location.pathname === '/assinaturas' ? 'ativo' : '')}>
          <span className="icone" aria-hidden>🛒</span>
          Gastos
        </NavLink>
        <NavLink to="/metas" className={({ isActive }) => (isActive ? 'ativo' : '')}>
          <span className="icone" aria-hidden>🪙</span>
          Metas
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
