import clsx from 'clsx';
import { motion } from 'framer-motion';
import { NavLink, Outlet, Link, useLocation } from 'react-router-dom';
import { SECTIONS } from '../lib/constants';
import { useApp } from '../lib/app-context';
import { api } from '../lib/api';
import { money, plural } from '../lib/format';
import { TierBadge, TierIcon } from './club';

export function Logo() {
  return (
    <Link to="/" className="flex shrink-0 items-center gap-2.5" aria-label="CS2 Pick'Em Club — на главную">
      <svg viewBox="0 0 40 40" className="h-9 w-9" aria-hidden>
        <rect x="1" y="1" width="38" height="38" rx="3" fill="#11161F" stroke="#2E3A4E" />
        <path d="M8 8h6M8 8v6M32 8h-6M32 8v6M8 32h6M8 32v-6M32 32h-6M32 32v-6" stroke="#F59E0B" strokeWidth="1.6" />
        <path d="M13.5 20.5l4.5 4.5 8.5-10" fill="none" stroke="#F59E0B" strokeWidth="3" strokeLinecap="square" />
      </svg>
      <div className="leading-none">
        <div className="font-display text-[19px] font-semibold uppercase tracking-[0.04em] text-white">
          Pick<span className="text-gold">’</span>Em
        </div>
        <div className="mt-0.5 text-[9px] font-bold uppercase tracking-[0.28em] text-mute">CS2 Major Club</div>
      </div>
    </Link>
  );
}

/** Вкладки разделов. Используется и сайтом, и админкой — поэтому названия идентичны. */
export function SectionNav({ base, layoutKey }: { base: string; layoutKey: string }) {
  return (
    <nav className="no-scrollbar flex gap-0.5 overflow-x-auto" aria-label="Разделы">
      {SECTIONS.map((s) => (
        <NavLink
          key={s.key}
          to={`${base}/${s.path}`}
          className={({ isActive }) =>
            clsx(
              'relative shrink-0 whitespace-nowrap px-3 py-2 font-display sm:py-2.5 text-[15px] font-medium uppercase tracking-[0.04em] transition',
              isActive ? 'text-white' : 'text-mute hover:text-fog',
            )
          }
        >
          {({ isActive }) => (
            <>
              <span className="relative">{s.label}</span>
              {isActive && (
                <motion.span
                  layoutId={`nav-${layoutKey}`}
                  className="absolute inset-x-3 bottom-0 h-0.5 bg-gold"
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
    <div className="flex items-center gap-2">
      <Link
        to="/club"
        className={clsx('flex items-center gap-1.5 rounded-md border bg-carbon px-2 py-1.5 sm:hidden', club?.gold_frame ? 'border-gold/70' : 'border-line')}
        aria-label={`Выслуга: ${club?.streak_months ?? 0} мес.`}
      >
        <span className="num text-sm font-bold text-white">{club?.streak_months ?? 0}м</span>
        {club?.tier && <TierIcon tier={club.tier} className="h-4 w-4" />}
      </Link>
      <Link
        to="/club"
        className={clsx(
          'hidden items-center gap-2 rounded-md border bg-carbon px-2.5 py-1.5 sm:flex',
          club?.gold_frame ? 'border-gold/70' : 'border-line',
        )}
        title="Непрерывная выслуга"
      >
        <div className="text-right leading-tight">
          <div className="num text-sm font-bold text-white">
            {club?.streak_months ?? 0}
            <span className="ml-1 font-sans text-[10px] font-semibold text-mute">
              {plural(club?.streak_months ?? 0, ['мес.', 'мес.', 'мес.'])} подряд
            </span>
          </div>
        </div>
        <TierBadge tier={club?.tier} />
      </Link>
      <Link to="/payouts" className="rounded-md border border-line bg-carbon px-2.5 py-1.5 text-right leading-tight" title="Призовой баланс">
        <div className="font-mono text-[9px] font-bold uppercase tracking-widest text-mute">Баланс</div>
        <div className="num text-sm font-bold text-emerald">{money(club?.wallet.available_cents ?? 0)}</div>
      </Link>
      {club?.is_admin && (
        <Link to="/admin/tournaments" className="hidden rounded-md border border-line px-3 py-2 text-xs font-bold uppercase tracking-wider text-fog hover:border-gold/60 md:block">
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
    <div className="min-h-dvh">
      {api.mode === 'demo' && <DemoBanner />}
      <header className="sticky top-0 z-40 border-b border-line bg-[#0b0f15]">
        <div className="safe-x mx-auto flex max-w-[1500px] items-center gap-4 py-2 sm:py-3">
          <Logo />
          <div className="hidden min-w-0 flex-1 xl:block">
            <SectionNav base="" layoutKey="site" />
          </div>
          <div className="ml-auto">
            <HeaderClub />
          </div>
        </div>
        <div className="safe-x mx-auto max-w-[1500px] pb-1 xl:hidden">
          <SectionNav base="" layoutKey="site-m" />
        </div>
      </header>
      <motion.main
        key={loc.pathname.split('/')[1]}
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25 }}
        className="safe-x mx-auto max-w-[1500px] py-3 safe-bottom sm:py-4"
      >
        <Outlet />
      </motion.main>
      <footer className="safe-x mx-auto max-w-[1500px] border-t border-line py-6 text-xs text-mute safe-bottom">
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
    <div className="relative z-50 border-b border-gold/30 bg-gold/10 text-amber-100">
      <div className="safe-x mx-auto flex max-w-[1500px] items-center gap-3 py-1.5 text-[11px] font-semibold">
        <span className="hazard h-3 w-6 shrink-0 rounded-sm" aria-hidden />
        <span className="truncate">
          Демо-режим: данные в браузере, расчёт призов и вывод недоступны. Подключите Supabase в <code className="font-mono">.env</code>.
        </span>
      </div>
    </div>
  );
}
