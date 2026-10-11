import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from 'react-router-dom';
import './index.css';
import { router } from './App';
import { createAppQueryClient } from '@/api/queryClient';
import { I18nProvider } from '@/i18n/I18nProvider';
import { getLocale, loadLocale } from '@/i18n/core';
import { ConfirmProvider } from '@/components/ui/ConfirmDialog';
import { Toaster } from '@/components/ui/Toaster';
import { AppErrorBoundary } from '@/pages/SystemPages';

const queryClient = createAppQueryClient();

function render() {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <I18nProvider>
        <AppErrorBoundary>
          <QueryClientProvider client={queryClient}>
            <ConfirmProvider>
              <RouterProvider router={router} future={{ v7_startTransition: true }} />
              <Toaster />
            </ConfirmProvider>
          </QueryClientProvider>
        </AppErrorBoundary>
      </I18nProvider>
    </StrictMode>,
  );
}

// English is a lazily loaded chunk: load it before the first render for users who chose it
// (no flash of Indonesian). Indonesian, the default, is bundled.
void loadLocale(getLocale()).finally(render);
