import type { ReactElement } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useMe } from './hooks';
import { Layout, Loading } from './components/Layout';
import { Login } from './pages/Login';
import { FirstAccount } from './pages/FirstAccount';
import { Invite } from './pages/Invite';
import { Forgot, ResetPassword } from './pages/Password';
import { Home } from './pages/Home';
import { Profile } from './pages/Profile';

function Private({ children }: { children: ReactElement }) {
  const me = useMe();
  const loc = useLocation();
  if (me.isLoading) return <Loading />;
  if (me.isError) return <Loading text="Não consegui conectar. Tentando de novo..." />;
  if (!me.data) return <Navigate to="/entrar" replace state={{ from: loc.pathname }} />;
  return children;
}

export function App() {
  return (
    <Routes>
      <Route path="/entrar" element={<Login />} />
      <Route path="/primeiro-acesso" element={<FirstAccount />} />
      <Route path="/convite/:token" element={<Invite />} />
      <Route path="/esqueci-senha" element={<Forgot />} />
      <Route path="/redefinir-senha" element={<ResetPassword />} />
      <Route
        element={
          <Private>
            <Layout />
          </Private>
        }
      >
        <Route index element={<Home />} />
        <Route path="/perfil" element={<Profile />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
