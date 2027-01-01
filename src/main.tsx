import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary';
import { I18nProvider } from './i18n/I18nContext';
import { installErrorReporting } from './utils/errorReporting';
import { installUsageReporting } from './utils/usage';
import './index.css';

if (import.meta.env.PROD) {
  installErrorReporting(__APP_BUILD_ID__);
  installUsageReporting();
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </I18nProvider>
  </StrictMode>,
);

if ('serviceWorker' in navigator) {
  if (import.meta.env.PROD) {
    window.addEventListener('load', () => {
      const versionedServiceWorkerUrl = `/sw.js?v=${encodeURIComponent(__APP_BUILD_ID__)}`;
      void navigator.serviceWorker.register(versionedServiceWorkerUrl);
    });
  } else if (import.meta.env.DEV) {
    void navigator.serviceWorker.getRegistrations().then((registrations) => {
      registrations.forEach((registration) => {
        void registration.unregister();
      });
    });
    if ('caches' in window) {
      void caches.keys().then((keys) => Promise.all(
        keys
          .filter((key) => key.startsWith('cloud-chess-pwa-'))
          .map((key) => caches.delete(key)),
      ));
    }
  }
}
