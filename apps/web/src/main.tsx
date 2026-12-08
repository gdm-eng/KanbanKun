import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router';
import { ApiErr } from './api.ts';
import { App } from './App.tsx';
import { trackScrollbarWidth } from './scrollbar.ts';
import { BASE_PATH } from './basePath.ts';
import './index.css';

const queryClient: QueryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: true, retry: 1 } },
  mutationCache: new MutationCache({
    // 保存の失敗はここでまとめて知らせる。同時編集の衝突なら最新データを取り直す。
    onError: (err) => {
      alert(err.message);
      if (err instanceof ApiErr && err.isConflict) queryClient.invalidateQueries();
    },
    onSuccess: () => queryClient.invalidateQueries(),
  }),
});

trackScrollbarWidth();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter basename={BASE_PATH || '/'}>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
