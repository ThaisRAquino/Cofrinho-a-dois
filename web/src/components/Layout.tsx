import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useOnline, useRealtime } from '../hooks';
import { useEffect, useState } from 'react';
import { Footer } from './Footer';
import { Welcome } from './Welcome';
import { Reacoes } from '../chibi/Reacoes';
import { get } from '../api';

/** Abas de dentro de Finanças: caminho, nome e outras telas que pertencem à mesma aba. */
const ABAS_FINANCAS: [string, string, string[]][] = [
  ['/financas', 'Resumo', ['/conferir', '/lembretes']],
  ['/contas', 'Contas', []],
  ['/parcelas', 'Parcelas', []],
  ['/gastos', 'Gastos', ['/entradas', '/assinaturas']],
  ['/metas', 'Metas', []],
];

export function Layout() {
  const online = useOnline();
  const live = useRealtime(true);
  const location = useLocation();
  const emFinancas = ABAS_FINANCAS.some(([to, , outras]) => location.pathname === to || location.pathname.startsWith(`${to}/`) || outras.includes(location.pathname));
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
        {emFinancas && (
          <nav className="sub-abas" aria-label="Finanças">
            {ABAS_FINANCAS.map(([to, nome, outras]) => (
              <NavLink key={to} to={to} className={({ isActive }) => (isActive || outras.includes(location.pathname) ? 'ativo' : '')}>
                {nome}
              </NavLink>
            ))}
          </nav>
        )}
        <Outlet context={{ live }} />
        <Footer />
      </main>
      <Welcome />
      <nav className="navegacao" aria-label="Menu principal">
        <NavLink to="/" end className={({ isActive }) => (isActive ? 'ativo' : '')}>
          <span className="icone" aria-hidden>🏠</span>
          Início
        </NavLink>
        <NavLink to="/agenda" className={({ isActive }) => (isActive ? 'ativo' : '')}>
          <span className="icone" aria-hidden>📅</span>
          Agenda
        </NavLink>
        <NavLink to="/financas" className={emFinancas ? 'ativo' : ''}>
          <span className="icone" aria-hidden>💰</span>
          Finanças
        </NavLink>
        <NavLink to="/perfil" className={({ isActive }) => (isActive ? 'ativo' : '')}>
          <span className="icone" aria-hidden>💜</span>
          Perfil
        </NavLink>
      </nav>
      <Reacoes />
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
