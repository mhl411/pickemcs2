import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { getLang, I18nProvider, loadLang } from './i18n';
import './index.css';
import { bootUrlLang } from './seo/boot';
import { initAnalytics } from './analytics';

// язык из адреса (/ru/…) — до первого рендера
bootUrlLang();
// Consent Mode v2: всё denied по умолчанию; gtag.js — только при наличии ключей в .env и (в basic-режиме) после согласия
initAnalytics();

// словарь текущего языка — до первого рендера, чтобы не мелькал русский текст
void loadLang(getLang()).finally(() => createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </I18nProvider>
  </StrictMode>,
));
