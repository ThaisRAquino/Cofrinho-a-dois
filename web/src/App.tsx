import { useEffect, type ReactElement } from 'react';
import { aplicarTema } from './theme';
import { useLocked } from './lock';
import { ApiError } from './api';
import { LockScreen } from './pages/LockScreen';
import { AcceptTerms } from './pages/AcceptTerms';
import { Privacy, TERMS_VERSION, Terms } from './pages/Legal';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useMe } from './hooks';
import { Layout, Loading } from './components/Layout';
import { Login } from './pages/Login';
import { FirstAccount } from './pages/FirstAccount';
import { Invite } from './pages/Invite';
import { Forgot, ResetPassword } from './pages/Password';
import { Home } from './pages/Home';
import { Profile } from './pages/Profile';
import { Bills } from './pages/Bills';
import { Finance } from './pages/Finance';
import { Agenda } from './pages/Agenda';
import { Reminders } from './pages/Reminders';
import { Chibizinho } from './pages/Chibizinho';
import { Updates } from './pages/Updates';
import { GoalDetail, Goals } from './pages/Goals';
import { Cards } from './pages/Cards';
import { Subscriptions } from './pages/Subscriptions';
import { Conferir } from './pages/Check';
import { Expenses } from './pages/Expenses';
import { Incomes } from './pages/Incomes';

function Private({ children }: { children: ReactElement }) {
  const me = useMe();
  const loc = useLocation();
  const locked = useLocked();
  if (locked || (me.error instanceof ApiError && me.error.status === 423)) return <LockScreen />;
  if (me.isLoading) return <Loading />;
  if (me.isError) return <Loading text="Não consegui conectar. Tentando de novo..." />;
  if (!me.data) return <Navigate to="/entrar" replace state={{ from: loc.pathname }} />;
  if (me.data.user.termsVersion < TERMS_VERSION) return <AcceptTerms />;
  return children;
}

export function App() {
  const tema = useMe().data?.user.theme;
  useEffect(() => {
    if (tema) aplicarTema(tema);
  }, [tema]);
  return (
    <Routes>
      <Route path="/entrar" element={<Login />} />
      <Route path="/primeiro-acesso" element={<FirstAccount />} />
      <Route path="/convite/:token" element={<Invite />} />
      <Route path="/esqueci-senha" element={<Forgot />} />
      <Route path="/redefinir-senha" element={<ResetPassword />} />
      <Route path="/termos" element={<Terms />} />
      <Route path="/privacidade" element={<Privacy />} />
      <Route
        element={
          <Private>
            <Layout />
          </Private>
        }
      >
        <Route index element={<Home />} />
        <Route path="/perfil" element={<Profile />} />
        <Route path="/perfil/atualizacoes" element={<Updates />} />
        <Route path="/perfil/chibizinho" element={<Chibizinho />} />
        <Route path="/financas" element={<Finance />} />
        <Route path="/contas" element={<Bills />} />
        <Route path="/lembretes" element={<Reminders />} />
        <Route path="/agenda" element={<Agenda />} />
        <Route path="/afazeres" element={<Navigate to="/agenda" replace />} />
        <Route path="/metas" element={<Goals />} />
        <Route path="/metas/:id" element={<GoalDetail />} />
        <Route path="/parcelas" element={<Cards />} />
        <Route path="/gastos" element={<Expenses />} />
        <Route path="/entradas" element={<Incomes />} />
        <Route path="/assinaturas" element={<Subscriptions />} />
        <Route path="/conferir" element={<Conferir />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
