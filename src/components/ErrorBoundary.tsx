import { Component, type ReactNode } from 'react';
import { t as tt } from '../i18n';

/** Ошибка в одном разделе не гасит весь сайт: шапка и меню остаются, вместо раздела — сообщение и перезагрузка */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.error(error);
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="mx-auto max-w-md px-6 py-16 text-center">
        <h1 className="font-display text-2xl text-white">{tt('Раздел не загрузился')}</h1>
        <p className="mt-2 text-sm text-mute">{tt('Обновите страницу. Если не помогло — напишите в поддержку.')}</p>
        <button type="button" onClick={() => window.location.reload()} className="mt-5 h-11 rounded bg-gold px-6 font-display text-sm font-semibold uppercase text-ink hover:bg-amber-400">
          {tt('Обновить страницу')}
        </button>
      </div>
    );
  }
}
