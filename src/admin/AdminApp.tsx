import clsx from 'clsx';
import type { MouseEvent } from 'react';
import { useSeo } from '../seo/useSeo';
import { LangSwitcher } from '../components/LangSwitcher';
import { SiteFooter } from '../components/SiteFooter';
import { AdminCup } from './AdminCup';
import { WelcomeHost } from '../components/guide';
import { AdminGuide } from './AdminGuide';
import { Link, NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAsync } from '../hooks/useAsync';
import { useApp } from '../lib/app-context';
import { rawApi as api } from '../lib/api';
import { DemoBanner, Logo, PhoneTabBar, ScrollReset, SectionNav } from '../components/Layout';
import { Empty, LoadError, Loader } from '../components/ui';
import { Glyph } from '../components/icons';
import { AdminTournaments } from './AdminTournaments';
import { AdminSeason } from './AdminSeason';
import { AdminClub } from './AdminClub';
import { AdminPayouts } from './AdminPayouts';
import { AdminTeams } from './AdminTeams';
import { AdminSecurity, SecondFactorGate } from './AdminSecurity';
import { mayLeave } from './draft';
import { t as tt, tr } from '../i18n';

/** Споры и возвраты видны с любой страницы: у спора в банке есть срок, а сами платежи — в «Клубной подписке» */
function AlertsLink() {
  const { pathname } = useLocation();
  const alerts = useAsync(() => api.admin.paymentAlerts(), [], [pathname]);
  if (!alerts.data?.length) return null;
  return (
    <Link to="/admin/club" title={tt('Платежи, которые надо разобрать')} aria-label={`${tt('Платежи, которые надо разобрать')}: ${alerts.data.length}`} className="press flex h-10 min-w-10 items-center justify-center gap-1.5 rounded-sm border border-ruby/50 bg-ruby/10 px-2 text-[13px] font-semibold text-red-300 hover:text-white">
      <Glyph name="warn" className="h-[18px] w-[18px] shrink-0" />
      <span className="hidden lg:inline">{tt('Платежи, которые надо разобрать')}:</span>
      <span className="num">{alerts.data.length}</span>
    </Link>
  );
}

/** Ссылка в другой раздел убирает форму с экрана. Новая вкладка (Ctrl, target) и ссылка на эту же страницу ничего не теряют */
const guard = (e: MouseEvent) => {
  const a = (e.target as Element).closest<HTMLAnchorElement>('a[href]');
  if (!a || a.target || e.ctrlKey || e.metaKey || e.shiftKey || a.pathname === window.location.pathname) return;
  if (mayLeave()) return;
  e.preventDefault();
  e.stopPropagation();
};

/**
 * Зеркальная админ-панель: вкладки строятся из того же массива SECTIONS,
 * что и навигация сайта, поэтому названия совпадают буква в букву.
 * Доступ проверяется сервером (RLS + is_admin() в RPC); здесь — только UX-гейт.
 */
export default function AdminApp() {
  const { ready, session, club, clubError, authError, refreshClub, retryAuth } = useApp();
  useSeo({ kind: 'admin' }); // noindex, закрыто и в robots.txt

  return (
    <div className="min-h-dvh" onClickCapture={guard}>
      {api.mode === 'demo' && <DemoBanner />}
      <header className="sticky top-0 z-40 border-b border-line bg-[#0b0f17]">
        <ScrollReset />
        <div className="safe-x mx-auto flex max-w-[1640px] items-center gap-3 py-2 sm:gap-4">
          <Logo />
          <span className="hidden rounded-sm border border-gold/60 bg-gold/10 px-2 py-0.5 text-[11px] min-[430px]:inline font-bold uppercase tracking-[0.2em] text-gold">Admin</span>
          <div className="ml-auto flex items-center gap-1.5 sm:gap-3">
            {club?.is_admin && <AlertsLink />}
            {club?.is_admin && (
              <NavLink
                to="/admin/security"
                aria-label={tt('Безопасность')}
                className={({ isActive }) => clsx('press flex h-10 min-w-10 items-center justify-center gap-1.5 rounded-sm border px-2 text-[13px] font-medium', isActive ? 'border-gold/60 text-white' : 'border-line text-mute hover:text-white')}
              >
                <Glyph name="shield" className="h-[18px] w-[18px] shrink-0" />
                <span className="hidden sm:inline">{tt('Безопасность')}</span>
              </NavLink>
            )}
            <LangSwitcher />
            <Link to="/tournaments" className="grid h-10 min-w-10 place-items-center whitespace-nowrap text-xs font-bold uppercase tracking-wider text-mute hover:text-white" title={tt('← На сайт')} aria-label={tt('← На сайт')}>
              <Glyph name="arrow" className="h-5 w-5 rotate-180 sm:hidden" />
              <span className="hidden sm:inline">{tt('← На сайт')}</span>
            </Link>
          </div>
        </div>
        <div className="safe-x mx-auto hidden max-w-[1640px] pb-2 lg:block">
          <SectionNav base="/admin" />
        </div>
      </header>
      <main className="safe-x mx-auto max-w-[1640px] py-3 pb-[calc(64px+env(safe-area-inset-bottom))] sm:py-4 md:pb-[max(1rem,env(safe-area-inset-bottom))]">
        {!ready ? (
          <Loader />
        ) : !session && authError ? (
          <LoadError error={authError} retry={retryAuth} />
        ) : session && !club ? (
          // вошёл, но ещё не знаем, админ ли это: «доступа нет» говорить рано
          clubError ? <LoadError error={clubError} retry={refreshClub} /> : <Loader />
        ) : club?.second_factor === 'required' ? (
          <SecondFactorGate />
        ) : !club?.is_admin ? (
          <Empty title={tt('Доступ только для администраторов')}>{tr('Войдите под учётной записью из таблицы <0>admins</0>. <1>Войти</1>', {}, [<code className="font-mono" />, <Link to="/login" className="text-gold" />])}</Empty>
        ) : (
          <Routes>
            <Route index element={<Navigate to="tournaments" replace />} />
            <Route path="tournaments" element={<AdminTournaments />} />
            <Route path="season" element={<AdminSeason />} />
            <Route path="cup" element={<AdminCup />} />
            <Route path="club" element={<AdminClub />} />
            <Route path="payment" element={<Navigate to="../club" replace />} />
            <Route path="payouts" element={<AdminPayouts />} />
            <Route path="tournaments/teams" element={<AdminTeams />} />
            <Route path="guide" element={<AdminGuide />} />
            <Route path="security" element={<AdminSecurity />} />
            {/* адрес абсолютный: относительный внутри path="*" дописывается к неверному пути и зацикливается */}
            <Route path="*" element={<Navigate to="/admin/tournaments" replace />} />
          </Routes>
        )}
      </main>
      <div className="pb-[calc(54px+env(safe-area-inset-bottom))] lg:pb-0">
        <SiteFooter />
      </div>
      <PhoneTabBar base="/admin" fixed />
      <WelcomeHost auto={false} />
    </div>
  );
}
