import { WelcomeHost, openWelcome } from './guide';
import clsx from 'clsx';
import { motion } from 'framer-motion';
import { useEffect, useRef } from 'react';
import { NavLink, Outlet, Link, useLocation } from 'react-router-dom';
import { SECTIONS } from '../lib/constants';
import { useApp } from '../lib/app-context';
import { api } from '../lib/api';
import { money } from '../lib/format';
import { TierIcon } from './club';
import { SectionIcon, UserIcon } from './icons';
import { TIER_META } from '../lib/constants';

export function Logo() {
  return (
    <Link to="/" className="flex shrink-0 items-center gap-2.5" aria-label="CS2 Pick'Em Club — на главную">
      <svg viewBox="0 0 40 40" className="h-8 w-8 sm:h-9 sm:w-9" aria-hidden>
        <rect x="1" y="1" width="38" height="38" rx="3" fill="#11161F" stroke="#2E3A4E" />
        <path d="M8 8h6M8 8v6M32 8h-6M32 8v6M8 32h6M8 32v-6M32 32h-6M32 32v-6" stroke="#F59E0B" strokeWidth="1.6" />
        <path d="M13.5 20.5l4.5 4.5 8.5-10" fill="none" stroke="#F59E0B" strokeWidth="3" strokeLinecap="square" />
      </svg>
      <div className="leading-none">
        <div className="font-display text-[17px] font-semibold uppercase tracking-[0.04em] text-white sm:text-[19px]">
          Pick<span className="text-gold">’</span>Em
        </div>
        <div className="mt-0.5 hidden text-[9px] font-bold uppercase tracking-[0.28em] text-mute min-[400px]:block">CS2 Major Club</div>
      </div>
    </Link>
  );
}

/** Вкладки разделов. Используется и сайтом, и админкой — поэтому названия идентичны. */
export function SectionNav({ base, layoutKey }: { base: string; layoutKey: string }) {
  const loc = useLocation();
  const ref = useRef<HTMLElement>(null);
  // на мобильном активная вкладка всегда в зоне видимости горизонтальной ленты
  useEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>('[aria-current="page"]');
    el?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }, [loc.pathname]);

  return (
    <nav ref={ref} className="no-scrollbar flex gap-0.5 overflow-x-auto" aria-label="Разделы">
      {SECTIONS.map((s) => (
        <NavLink
          key={s.key}
          to={`${base}/${s.path}`}
          className={({ isActive }) =>
            clsx(
              'group relative flex shrink-0 items-center gap-2 whitespace-nowrap rounded-sm px-2 py-2 font-display text-[13px] font-medium tracking-[0.03em] lg:px-2.5 lg:text-[14px] transition-colors sm:py-2.5',
              isActive ? 'text-white' : 'text-mute hover:bg-white/[0.03] hover:text-fog',
            )
          }
        >
          {({ isActive }) => (
            <>
              <SectionIcon name={s.key} className={clsx('h-4 w-4 transition-colors', isActive ? 'text-gold' : 'text-[#56637a] group-hover:text-fog')} />
              <span className="relative">{s.label}</span>
              {isActive && (
                <motion.span
                  layoutId={`nav-${layoutKey}`}
                  className="absolute inset-x-2 bottom-0 h-0.5 bg-gold shadow-[0_0_8px_rgb(245_158_11/0.6)]"
                  transition={{ type: 'spring', damping: 32, stiffness: 420 }}
                />
              )}
            </>
          )}
        </NavLink>
      ))}
    </nav>
  );
}

/**
 * Телефон: все основные вкладки сразу видны — нижняя панель на 4 равные колонки
 * (иконка + короткая подпись), без горизонтального скролла. Полное название — в aria-label.
 */
export function PhoneTabBar({ base, fixed }: { base: string; fixed?: boolean }) {
  return (
    <nav
      className={clsx(
        'z-40 grid shrink-0 grid-cols-5 border-t border-line bg-[#0b0f17] pb-[env(safe-area-inset-bottom)] md:hidden',
        fixed && 'fixed inset-x-0 bottom-0',
      )}
      aria-label="Разделы"
    >
      {SECTIONS.map((s) => (
        <NavLink
          key={s.key}
          to={`${base}/${s.path}`}
          aria-label={s.label}
          className={({ isActive }) =>
            clsx('relative flex h-[54px] min-w-0 flex-col items-center justify-center gap-1 transition-colors active:bg-white/[0.04]', isActive ? 'text-white' : 'text-mute')
          }
        >
          {({ isActive }) => (
            <>
              {isActive && <span className="absolute inset-x-3 top-0 h-0.5 bg-gold shadow-[0_0_8px_rgb(245_158_11/0.6)]" />}
              <SectionIcon name={s.key} className={clsx('h-5 w-5', isActive ? 'text-gold' : 'text-[#7d8899]')} />
              <span className="whitespace-nowrap font-display text-[11px] font-medium uppercase tracking-[0.06em]">{s.short}</span>
            </>
          )}
        </NavLink>
      ))}
    </nav>
  );
}

/** Сброс вертикального скролла при смене раздела */
export function ScrollReset() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
    // на телефоне прокручивается не окно, а рабочая зона вкладки
    document.getElementById('app-scroll')?.scrollTo({ top: 0 });
  }, [pathname]);
  return null;
}

function HeaderClub() {
  const { session, club } = useApp();
  if (!session) {
    return (
      <Link to="/login" className="rounded-md border border-gold/50 bg-gold/10 px-3 py-2 text-xs font-bold uppercase tracking-wider text-gold hover:bg-gold/20">
        Войти
      </Link>
    );
  }
  return (
    <div className="flex items-center gap-1.5">
      <Link
        to="/club"
        className={clsx(
          'group flex items-stretch overflow-hidden rounded-sm border bg-[#121824] transition-colors hover:border-gold/60',
          club?.gold_frame ? 'border-gold/70' : 'border-line',
        )}
        title="Ранг стажа и призовой баланс"
      >
        <span className="flex items-center gap-1.5 px-2 py-1.5">
          {club?.tier ? <TierIcon tier={club.tier} className="h-5 w-5" /> : <span className="h-2 w-2 rounded-full bg-mute" />}
          <span className="hidden leading-none sm:block">
            <span className="block text-[11px] font-bold uppercase tracking-[0.08em]" style={{ color: club?.tier ? TIER_META[club.tier].color : '#7d8899' }}>
              {club?.tier ? TIER_META[club.tier].title : 'Без клуба'}
            </span>
            <span className="num block text-[10px] text-mute">{club?.streak_months ?? 0} мес. подряд</span>
          </span>
          <span className="num text-xs font-bold text-white sm:hidden">{club?.streak_months ?? 0}м</span>
        </span>
        <span className="flex flex-col justify-center border-l border-line bg-[#0b0f17] px-2 py-1 text-right leading-none">
          <span className="hidden text-[9px] font-bold uppercase tracking-[0.12em] text-mute sm:block">Баланс</span>
          <span className="num text-sm font-bold text-emerald">{money(club?.wallet.available_cents ?? 0)}</span>
        </span>
      </Link>
      <button
        onClick={openWelcome}
        className="grid h-9 w-9 shrink-0 place-items-center rounded-sm border border-line bg-[#121824] font-display text-[15px] text-mute transition-colors hover:border-gold/60 hover:text-white"
        title="Справка / Гид"
        aria-label="Справка / Гид"
      >
        ?
      </button>
      <NavLink
        to="/account"
        className={({ isActive }) =>
          clsx(
            'grid h-9 w-9 place-items-center rounded-sm border bg-[#121824] transition-colors hover:border-gold/60 hover:text-white',
            isActive ? 'border-gold text-gold' : 'border-line text-mute',
          )
        }
        title="Аккаунт игрока"
        aria-label="Аккаунт игрока"
      >
        <UserIcon />
      </NavLink>
      {club?.is_admin && (
        <Link to="/admin/tournaments" className="hidden h-9 items-center rounded-sm border border-line px-2.5 text-xs font-bold uppercase tracking-wider text-fog hover:border-gold/60 md:flex">
          Админ
        </Link>
      )}
    </div>
  );
}

export function SiteLayout() {
  const loc = useLocation();
  const { club } = useApp();
  return (
    <div className="flex h-[100dvh] max-h-[100dvh] flex-col overflow-hidden pt-[env(safe-area-inset-top)] md:block md:h-auto md:max-h-none md:min-h-dvh md:overflow-visible md:pt-0">
      {api.mode === 'demo' && <DemoBanner />}
      <header className="z-40 shrink-0 border-b border-line bg-[#0b0f17] md:sticky md:top-0">
        <ScrollReset />
        <div className="safe-x mx-auto flex max-w-[1640px] items-center gap-4 py-1.5 sm:py-3">
          <Logo />
          <div className="hidden min-w-0 flex-1 min-[1560px]:block">
            <SectionNav base="" layoutKey="site" />
          </div>
          <div className="ml-auto">
            <HeaderClub />
          </div>
        </div>
        <div className="safe-x mx-auto hidden max-w-[1640px] pb-1 md:max-[1559px]:block">
          <SectionNav base="" layoutKey="site-m" />
        </div>
      </header>
      <div id="app-scroll" className="min-h-0 w-full flex-1 overflow-y-auto overscroll-contain md:overflow-visible">
        <motion.main
          key={loc.pathname.split('/')[1]}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25 }}
          className="safe-x mx-auto h-full max-w-[1640px] py-2 md:h-auto md:py-4"
        >
          <Outlet />
        </motion.main>
      </div>
      <PhoneTabBar base="" />
      <WelcomeHost />
      <footer className="safe-x mx-auto hidden max-w-[1640px] border-t border-line py-6 text-xs text-mute safe-bottom md:block">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span>CS2 Pick’Em Club — конкурс прогнозистов по очкам, без букмекерских коэффициентов.</span>
          {club?.is_admin && (
            <Link to="/admin/tournaments" className="text-gold hover:underline md:hidden">
              Админ-панель
            </Link>
          )}
        </div>
      </footer>
    </div>
  );
}

export function DemoBanner() {
  return (
    <div className="relative z-50 shrink-0 border-b border-gold/30 bg-gold/10 text-amber-100">
      <div className="safe-x mx-auto flex max-w-[1640px] items-center gap-2 py-1 text-[10px] font-semibold sm:gap-3 sm:py-1.5 sm:text-[11px]">
        <span className="hazard h-2.5 w-5 shrink-0 rounded-sm sm:h-3 sm:w-6" aria-hidden />
        <span className="truncate">
          Демо-режим: данные в браузере, расчёт призов и вывод недоступны. Подключите Supabase в <code className="font-mono">.env</code>.
        </span>
      </div>
    </div>
  );
}
