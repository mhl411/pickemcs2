// первым: ссылку из письма нужно прочитать до того, как App создаст клиент Supabase
import { bootUrlLang } from './seo/boot';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { getLang, I18nProvider, loadLang } from './i18n';
import './index.css';
import { initAnalytics } from './analytics';

// язык из адреса (/ru/…) — до первого рендера
bootUrlLang();
// Consent Mode v2: всё denied по умолчанию; gtag.js — только при наличии ключей в .env и (в basic-режиме) после согласия
initAnalytics();

const render = () =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <I18nProvider>
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </I18nProvider>
    </StrictMode>,
  );

// словарь текущего языка — до первого рендера, чтобы не мелькал русский текст; не загрузился — сайт всё равно открывается
void loadLang(getLang()).then(render, render);
