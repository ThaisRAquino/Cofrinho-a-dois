import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
import './styles.css';
import './components/InstallApp';
import { temaInicial } from './theme';
import { lockOnColdStart } from './lock';
import { ApiError } from './api';
import { autoUpdate } from './update';

temaInicial();
autoUpdate();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (n, e) => !(e instanceof ApiError && [401, 403, 404, 423].includes(e.status)) && n < 2,
      refetchOnWindowFocus: true,
    },
  },
});

lockOnColdStart().finally(() =>
  createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
),
);
