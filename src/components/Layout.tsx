import { WelcomeHost, openWelcome } from './guide';
import clsx from 'clsx';
import { ErrorBoundary } from './ErrorBoundary';
import { LangSwitcher } from './LangSwitcher';
import { CookieBanner, SiteFooter } from './SiteFooter';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, Outlet, Link, useLocation, useNavigate } from 'react-router-dom';
import { forgetSent, takeNext } from '../lib/next';
import { emailLink } from '../seo/boot';
import { SupportChatWidget } from './SupportChat';
import { SECTIONS } from '../lib/constants';
import { useApp } from '../lib/app-context';
import { api } from '../lib/api';
import { money, plural } from '../lib/format';
import { TierIcon } from './club';
import { Button, Modal, Spinner } from './ui';
import { Glyph, SectionIcon, UserIcon } from './icons';
import { TIER_META } from '../lib/constants';
import { t as tt, tr } from '../i18n';

export function Logo() {
  return (
    <Link to="/" className="flex shrink-0 items-center gap-2.5" aria-label={tt('CS2 Pick\'Em Club — на главную')}>
      <svg viewBox="0 0 40 40" className="h-8 w-8 sm:h-9 sm:w-9" aria-hidden>
        <rect x="1" y="1" width="38" height="38" rx="3" fill="#11161F" stroke="#2E3A4E" />
        <path d="M8 8h6M8 8v6M32 8h-6M32 8v6M8 32h6M8 32v-6M32 32h-6M32 32v-6" stroke="#F59E0B" strokeWidth="1.6" />
        <path d="M13.5 20.5l4.5 4.5 8.5-10" fill="none" stroke="#F59E0B" strokeWidth="3" strokeLinecap="square" />
      </svg>
      <div className="hidden leading-none min-[370px]:block">
        <div className="font-display text-[17px] font-semibold uppercase tracking-[0.04em] text-white sm:text-[19px]">
          Pick<span className="text-gold">’</span>Em
        </div>
        <div className="mt-1 hidden whitespace-nowrap text-[11px] font-medium leading-none text-mute min-[400px]:block lg:hidden 2xl:block">CS2 Major Club</div>
      </div>
    </Link>
  );
}

/** Вкладки разделов. Используется и сайтом, и админкой — поэтому названия идентичны. */
/** Сайт: «Турниры» ведут на главную /{язык}/ (канонический адрес списка); подсветка — и для /tournaments/… */
function sectionTo(base: string, path: string) {
  return base === '' && path === 'tournaments' ? '/' : `${base}/${path}`;
}
function sectionActive(base: string, path: string, pathname: string, isActive: boolean) {
  // скрытый шаг оплаты (/payment) относится к разделу «Клубная подписка»
  if (path === 'club' && pathname.startsWith(`${base}/payment`)) return true;
  if (base === '' && path === 'tournaments') return pathname === '/' || pathname.startsWith('/tournaments');
  return isActive;
}

/**
 * Разделы в шапке. compact — одна строка с логотипом: короткие подписи до 1536px, полные — шире
 * (полное название всегда в aria-label). Активная вкладка отмечена линией под текстом.
 */
export function SectionNav({ base, compact }: { base: string; compact?: boolean }) {
  const loc = useLocation();
  const ref = useRef<HTMLElement>(null);
  // активная вкладка всегда в зоне видимости горизонтальной ленты
  useEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>('[aria-current="page"]');
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [loc.pathname]);

  return (
    <nav ref={ref} className="no-scrollbar flex min-w-0 overflow-x-auto" aria-label={tt('Разделы')}>
      {SECTIONS.map((s) => {
        const to = sectionTo(base, s.path);
        return (
          <NavLink
            key={s.key}
            to={to}
            end={to === '/'}
            aria-label={s.label}
            className={({ isActive: hit }) =>
              clsx(
                'relative flex shrink-0 items-center whitespace-nowrap px-3 font-display text-[14px] font-medium tracking-[0.02em] transition-colors duration-150',
                compact ? 'h-14' : 'h-11',
                'after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:bg-gold after:transition-opacity after:duration-150 focus-visible:-outline-offset-2',
                sectionActive(base, s.path, loc.pathname, hit) ? 'text-white after:opacity-100' : 'text-mute after:opacity-0 hover:text-fog',
              )
            }
          >
            {compact ? (
              <>
                <span className="2xl:hidden">{s.short}</span>
                <span className="hidden 2xl:inline">{s.label}</span>
              </>
            ) : (
              s.label
            )}
          </NavLink>
        );
      })}
    </nav>
  );
}

/**
 * Телефон: все основные вкладки сразу видны — нижняя панель на 4 равные колонки
 * (иконка + короткая подпись), без горизонтального скролла. Полное название — в aria-label.
 */
export function PhoneTabBar({ base, fixed }: { base: string; fixed?: boolean }) {
  const loc = useLocation();
  return (
    <nav
      className={clsx(
        'z-40 grid shrink-0 grid-cols-6 border-t border-line bg-ink pb-[env(safe-area-inset-bottom)] lg:hidden',
        fixed && 'fixed inset-x-0 bottom-0',
      )}
      aria-label={tt('Разделы')}
    >
      {SECTIONS.map((s) => (
        <NavLink
          key={s.key}
          to={sectionTo(base, s.path)}
          end={sectionTo(base, s.path) === '/'}
          aria-label={s.label}
          className={({ isActive: hit }) =>
            clsx('relative flex h-[54px] min-w-0 flex-col items-center justify-center gap-1 transition-colors active:bg-white/[0.04]', sectionActive(base, s.path, loc.pathname, hit) ? 'text-white' : 'text-mute')
          }
        >
          {({ isActive: hit }) => {
            const isActive = sectionActive(base, s.path, loc.pathname, hit);
            return (
            <>
              {isActive && <span className="absolute inset-x-3 top-0 h-0.5 bg-gold" />}
              <SectionIcon name={s.key} className={clsx('h-5 w-5', isActive ? 'text-gold' : 'text-mute')} />
              <span className="whitespace-nowrap font-display text-[11px] font-medium uppercase tracking-[0.06em]">{s.short}</span>
            </>
            );
          }}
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

/** «8 месяцев подряд» — выслуга в шапке и профиле */
export const streakText = (n: number) => plural(n, [tt('{n} месяц подряд', { n }), tt('{n} месяца подряд', { n }), tt('{n} месяцев подряд', { n })]);

/** Вместо данных, которые не пришли: сказать об этом и дать повторить */
function RetryChip({ text, onRetry }: { text: string; onRetry: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        void onRetry().finally(() => setBusy(false));
      }}
      title={tt('Повторить')}
      aria-label={`${text}. ${tt('Повторить')}`}
      className="press flex h-9 items-center gap-1.5 whitespace-nowrap rounded-sm border border-ruby/40 bg-ruby/10 px-2.5 text-[12px] font-semibold text-red-200 hover:border-ruby/70"
    >
      {busy ? <Spinner className="h-3.5 w-3.5" /> : <Glyph name="refresh" className="h-3.5 w-3.5" />}
      {text}
    </button>
  );
}

function HeaderClub() {
  const { session, club, ready, authError, clubError, refreshClub, retryAuth } = useApp();
  const balance = club?.wallet.available_cents ?? 0;
  if (!session) {
    if (authError) return <RetryChip text={tt('Нет связи')} onRetry={retryAuth} />;
    if (!ready) return <span className="h-9 w-[76px] rounded-sm border border-line bg-carbon" role="status" aria-label={tt('Загрузка…')} />;
    return (
      <Link to="/login" className="press flex h-9 items-center rounded-sm border border-line-2 bg-carbon-2 px-3.5 font-display text-[13px] text-white hover:border-fog/50">{tt('Войти')}</Link>
    );
  }
  return (
    <div className="flex items-center gap-1.5">
      {club ? (
        <Link
          to="/club"
          className={clsx('press flex h-9 items-stretch overflow-hidden rounded-sm border bg-carbon hover:border-line-2', club.gold_frame ? 'border-gold/70' : 'border-line')}
          title={tt('Ранг стажа и призовой баланс')}
        >
          <span className="flex items-center gap-1.5 px-2">
            {club.tier ? <TierIcon tier={club.tier} className="h-5 w-5" /> : <span className="h-2 w-2 rounded-full bg-mute" />}
            <span className="hidden leading-none sm:block">
              <span className="block text-[12px] font-semibold" style={{ color: club.tier ? TIER_META[club.tier].color : '#7d8899' }}>
                {club.tier ? TIER_META[club.tier].title : tt('Без клуба')}
              </span>
              <span className="mt-0.5 block text-[11px] text-mute">{streakText(club.streak_months)}</span>
            </span>
            <span className="num whitespace-nowrap text-xs font-bold text-white sm:hidden">{tr('{v}м', { v: club.streak_months })}</span>
          </span>
          <span className="flex flex-col justify-center border-l border-line bg-ink px-2.5 text-right leading-none">
            <span className="hidden text-[11px] text-mute sm:block">{tt('Баланс')}</span>
            <span className="num hidden text-sm font-bold text-emerald sm:block">{money(balance)}</span>
            {/* от 10 000 $ на телефоне без центов: иначе кнопка профиля уезжает за край. Точная сумма — в профиле */}
            <span className="num text-sm font-bold text-emerald sm:hidden">{money(balance < 1_000_000 ? balance : Math.floor(balance / 100) * 100)}</span>
          </span>
        </Link>
      ) : clubError ? (
        <RetryChip text={tt('Не загрузилось')} onRetry={refreshClub} />
      ) : (
        <span className="h-9 w-[92px] rounded-sm border border-line bg-carbon sm:w-[190px]" role="status" aria-label={tt('Загрузка…')} />
      )}
      <button
        onClick={openWelcome}
        className="press hidden h-9 w-9 shrink-0 place-items-center rounded-sm border border-line bg-carbon text-mute hover:border-line-2 hover:text-white min-[430px]:grid"
        title={tt('Как играть')}
        aria-label={tt('Как играть')}
      >
        <Glyph name="help" className="h-[18px] w-[18px]" />
      </button>
      <NavLink
        to="/account"
        className={({ isActive }) =>
          clsx(
            'press grid h-9 w-9 shrink-0 place-items-center rounded-sm border bg-carbon hover:border-line-2 hover:text-white',
            isActive ? 'border-line-2 text-white' : 'border-line text-mute',
          )
        }
        title={tt('Аккаунт игрока')}
        aria-label={tt('Аккаунт игрока')}
      >
        <UserIcon />
      </NavLink>
      {/* пока код второго фактора не введён, is_admin ложно, — а вводят его как раз в админке */}
      {(club?.is_admin || club?.second_factor) && (
        <Link to="/admin/tournaments" className="press hidden h-9 items-center rounded-sm px-2.5 text-[13px] font-medium text-mute hover:text-white md:flex">{tt('Админ')}</Link>
      )}
    </div>
  );
}

/**
 * После входа по ссылке из письма — вернуть игрока туда, откуда он ушёл на вход (например, в поддержку).
 * Если письмо запрашивали не в этом браузере, сначала спрашиваем: по чужой ссылке игрок незаметно оказался бы в чужом аккаунте.
 */
function PostLoginReturn() {
  const { session, ready, toast, fail } = useApp();
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);
  const link = api.foreignLink?.() ?? null;
  const answer = async (yes: boolean) => {
    setBusy(true);
    emailLink.ok = yes; // страницу с вопросом могли перезагрузить, а ключей в адресе уже не было
    try {
      await api.answerLink?.(yes);
      if (!yes) toast(tt('Ссылка больше не действует'));
    } catch (e) {
      emailLink.ok = false;
      fail(e);
    }
    setBusy(false);
  };
  useEffect(() => {
    if (!session || link !== null) return;
    forgetSent();
    // только вкладка, открытая самой ссылкой: остальные тоже узнают о входе, но уводить их со страницы нельзя.
    // Страница входа, которая ждала в другой вкладке, уходит с себя сама
    if (!emailLink.ok) return;
    emailLink.ok = false;
    const next = takeNext();
    if (next) nav(next, { replace: true });
  }, [session, link, nav]);
  return (
    <Modal sticky open={ready && link !== null} onClose={() => !busy && void answer(false)} title={tt('Войти по ссылке из письма?')}>
      <div className="space-y-2 text-sm leading-relaxed text-fog">
        <p>{tr('Это вход в аккаунт {v}. Письмо запросили не в этом браузере: если адрес не ваш, не входите — вы окажетесь в чужом аккаунте.', { v: <b className="wrap-anywhere text-white">{link}</b> })}</p>
        {session && <p>{tr('Вы вошли как {v}', { v: <b className="wrap-anywhere text-white">{session.email}</b> })}</p>}
      </div>
      <div className="mt-5 flex flex-wrap gap-2">
        <Button loading={busy} onClick={() => void answer(true)}>{tt('Войти')}</Button>
        <Button variant="outline" disabled={busy} onClick={() => void answer(false)}>{tt('Не входить')}</Button>
      </div>
    </Modal>
  );
}

/** Полоса под шапкой: то, что касается всех разделов сразу */
function AccountNotice() {
  const { session, club, ready, authError } = useApp();
  // библиотека входа повторяет запрос до минуты: всё это время страницы просто «загружаются»
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (ready) return setSlow(false);
    const t = setTimeout(() => setSlow(true), 7000);
    return () => clearTimeout(t);
  }, [ready]);
  const text = slow
    ? tt('Сервер входа долго не отвечает. Проверьте интернет — попытки продолжаются.')
    : !session && authError
      ? tt('Не удалось проверить вход: сервер не отвечает. Ваши прогнозы и баланс на месте — они появятся, когда связь вернётся.')
      : club?.is_banned
        ? tt('Аккаунт заблокирован: прогнозы, оплата и вывод недоступны. Если это ошибка, напишите в поддержку.')
        : null;
  if (!text) return null;
  return (
    <div role="alert" className="shrink-0 border-b border-ruby/40 bg-[#2a1114] text-red-100">
      <div className="safe-x mx-auto flex max-w-[1640px] items-start gap-2 py-1.5 text-[12px] leading-snug sm:text-[13px]">
        <Glyph name="warn" className="mt-px h-4 w-4 shrink-0" />
        <span>
          {text}
          {club?.is_banned && (
            <Link to="/support" className="ms-1.5 whitespace-nowrap font-semibold text-white underline underline-offset-2">
              {tt('Написать в поддержку')}
            </Link>
          )}
        </span>
      </div>
    </div>
  );
}

/** children — вместо раздела из маршрута (заглушки админки) */
export function SiteLayout({ children }: { children?: ReactNode }) {
  const loc = useLocation();
  return (
    <div className="flex h-[100dvh] max-h-[100dvh] flex-col overflow-hidden pt-[env(safe-area-inset-top)]">
      {api.mode === 'demo' && <DemoBanner />}
      <header className="z-40 shrink-0 border-b border-line bg-ink">
        <ScrollReset />
        <PostLoginReturn />
        <div className="safe-x mx-auto flex h-14 max-w-[1640px] items-center gap-4 xl:gap-6">
          <Logo />
          <div className="hidden min-w-0 flex-1 self-end lg:block">
            <SectionNav base="" compact />
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            <LangSwitcher />
            <HeaderClub />
          </div>
        </div>
      </header>
      <AccountNotice />
      {/* вкладки открываются десятки раз за визит — переход без анимации */}
      <div id="app-scroll" className="relative min-h-0 w-full flex-1 overflow-y-auto overscroll-contain">
        <main key={loc.pathname.split('/')[1]} className="safe-x mx-auto h-full max-w-[1640px] py-2.5 short:h-auto lg:py-4">
          <ErrorBoundary key={loc.pathname}>
            {children ?? <Outlet />}
          </ErrorBoundary>
        </main>
      </div>
      <CookieBanner />
      <SiteFooter />
      <PhoneTabBar base="" />
      <WelcomeHost />
      <SupportChatWidget />
    </div>
  );
}

export function DemoBanner() {
  return (
    <div className="relative z-50 shrink-0 border-b border-line bg-carbon-2 text-fog">
      <div className="safe-x mx-auto flex max-w-[1640px] items-center gap-2 py-1 text-[11px] sm:text-[12px]">
        <Glyph name="info" className="h-3.5 w-3.5 shrink-0 text-sky" />
        <span className="truncate">{tr('Демо-режим: данные хранятся в этом браузере, деньги ненастоящие, вывода нет. Подключите Supabase в <0>.env</0>.', {}, [<code className="font-mono" />])}</span>
      </div>
    </div>
  );
}
