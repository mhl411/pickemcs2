import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { applyConsent } from '../analytics';
import { ANALYTICS_ENABLED, openConsentSettings, readConsent, writeConsent } from '../analytics/consent';
import { t as tt } from '../i18n';

/**
 * Тонкий футер на всех страницах и языках: блог, политика конфиденциальности, условия,
 * настройки cookie и дисклеймер независимого проекта. Встроен в поток экрана (не поверх контента).
 */
export function SiteFooter({ base = '' }: { base?: string }) {
  const links: [string, string][] = [
    [`${base}/blog`, tt('Блог')],
    [`${base}/privacy`, tt('Конфиденциальность')],
    [`${base}/terms`, tt('Условия')],
    [`${base}/support`, tt('Поддержка')],
  ];
  return (
    <footer className="safe-x shrink-0 border-t border-line bg-ink">
      <div className="mx-auto flex max-w-[1640px] items-center gap-x-3 overflow-x-auto whitespace-nowrap py-1 text-[11px] text-mute no-scrollbar lg:gap-x-4 lg:text-[12px]">
        {links.map(([to, label]) => (
          <Link key={to} to={to} className="inline-flex h-7 items-center hover:text-white">
            {label}
          </Link>
        ))}
        {ANALYTICS_ENABLED && (
          <button type="button" onClick={openConsentSettings} className="inline-flex h-7 items-center hover:text-white">
            {tt('Настройки cookie')}
          </button>
        )}
        <span className="ml-auto hidden text-mute md:inline">{tt('Независимый фан-проект. Не связан с Valve; Counter-Strike — товарный знак Valve Corporation.')}</span>
      </div>
    </footer>
  );
}

/**
 * Плашка согласия на cookie (Google Consent Mode v2). Внизу экрана, в потоке вёрстки над нижней
 * панелью — не перекрывает таблицы и кнопки прогнозов. «Принять все» / «Только необходимые».
 * Без ключей Google (.env) не показывается: readConsent() сам отвечает «только необходимые».
 */
export function CookieBanner() {
  const [open, setOpen] = useState(() => !readConsent());
  useEffect(() => {
    const on = () => setOpen(true);
    window.addEventListener('pickem:consent', on);
    return () => window.removeEventListener('pickem:consent', on);
  }, []);
  if (!open) return null;
  const choose = (all: boolean) => {
    applyConsent(writeConsent(all, all));
    setOpen(false);
    window.dispatchEvent(new CustomEvent('pickem:consent-set'));
  };
  return (
    <section
      role="region"
      aria-label={tt('Согласие на cookie')}
      className="safe-x shrink-0 border-t border-gold/30 bg-[#11161F]"
    >
      <div className="mx-auto flex max-w-[1640px] flex-col gap-2 py-2 sm:flex-row sm:items-center sm:gap-4">
        <p className="min-w-0 flex-1 text-[12px] leading-snug text-fog sm:text-[13px]">
          {tt('Мы используем необходимые cookie для работы сайта, а с вашего согласия — аналитику и рекламные cookie Google, чтобы улучшать сервис и измерять рекламу.')}{' '}
          <Link to="/privacy" className="whitespace-nowrap text-gold hover:underline">
            {tt('Подробнее')}
          </Link>
        </p>
        <div className="grid shrink-0 grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => choose(false)}
            className={clsx('h-9 rounded-sm border border-line px-3 text-[12px] font-semibold text-fog hover:border-gold/60 hover:text-white sm:text-[13px]')}
          >
            {tt('Только необходимые')}
          </button>
          <button
            type="button"
            onClick={() => choose(true)}
            className="h-9 rounded-sm bg-gold px-3 text-[12px] font-bold text-ink hover:brightness-110 sm:text-[13px]"
          >
            {tt('Принять все')}
          </button>
        </div>
      </div>
    </section>
  );
}
