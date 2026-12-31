import clsx from 'clsx';
import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useLocation } from 'react-router-dom';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useSubscription } from '../hooks/useSubscription';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { useDialog } from '../hooks/useDialog';
import { ProBadge } from './pro';
import { Button, LoadError, Loader } from './ui';
import { errorText } from '../lib/errors';
import { dateTime, uuid } from '../lib/format';
import { readConsent } from '../analytics/consent';
import type { SupportGuest, SupportTicket } from '../lib/types';
import { getLocale, t as tt } from '../i18n';

const GUEST_KEY = 'pickem.support.guest';
const READ_KEY = 'pickem.support.read';
/** черновик сообщения: смена языка пересобирает страницу, а набранное пропадать не должно */
const DRAFT_KEY = 'pickem.support.draft';

/** skip — игрок, который ответил, что диалог гостя не его */
type Guest = SupportGuest & { skip?: string };

function readGuest(): Guest | null {
  try {
    const v = JSON.parse(localStorage.getItem(GUEST_KEY) ?? 'null') as Guest | null;
    return v?.token && v.email ? v : null;
  } catch {
    return null;
  }
}
function saveGuest(g: Guest | null) {
  try {
    if (g) localStorage.setItem(GUEST_KEY, JSON.stringify(g));
    else localStorage.removeItem(GUEST_KEY);
  } catch {
    /* ignore */
  }
}
function readDraft(): string {
  try {
    return sessionStorage.getItem(DRAFT_KEY) ?? '';
  } catch {
    return '';
  }
}
function saveDraft(v: string) {
  try {
    if (v) sessionStorage.setItem(DRAFT_KEY, v);
    else sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    /* ignore */
  }
}
function readMarks(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(READ_KEY) ?? '{}');
  } catch {
    return {};
  }
}
function markRead(t: SupportTicket) {
  try {
    const m = readMarks();
    m[t.id] = t.messages.filter((x) => x.is_staff).length;
    localStorage.setItem(READ_KEY, JSON.stringify(m));
  } catch {
    /* ignore */
  }
}
const unreadOf = (t: SupportTicket | null) => (t ? Math.max(0, t.messages.filter((x) => x.is_staff).length - (readMarks()[t.id] ?? 0)) : 0);

function HeadsetIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className ?? 'h-5 w-5'} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="square" aria-hidden>
      <path d="M4.5 14v-2a7.5 7.5 0 0 1 15 0v2" />
      <path d="M4.5 13H7v5.5H4.5zM17 13h2.5v5.5H17z" />
      <path d="M19.5 18.5c0 1.5-1.6 2.5-4.2 2.5H13" />
    </svg>
  );
}

/** Сегодняшнее сообщение — только время, более старое — с датой */
const time = (iso: string) => {
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString() ? new Intl.DateTimeFormat(getLocale(), { hour: '2-digit', minute: '2-digit' }).format(d) : dateTime(iso);
};
const visible = () => document.visibilityState === 'visible';

/** Состояние текущего диалога: игрок — по аккаунту, гость — по токену браузера. enabled: false — чат на странице уже есть, второй раз не спрашиваем */
export function useSupportChat(active: boolean, enabled = true) {
  const { session } = useApp();
  const uid = session?.userId;
  const [guest, setGuest] = useState<Guest | null>(() => readGuest());
  // пока виджет был выключен, адрес гостя могла сохранить страница «Поддержка»
  useEffect(() => {
    if (enabled) setGuest((g) => { const v = readGuest(); return JSON.stringify(v) === JSON.stringify(g) ? g : v; });
  }, [enabled]);
  const who = uid ?? guest?.token ?? '';
  // список помнит, чей он: после входа или выхода чужой диалог не покажется даже на миг
  const [state, setState] = useState<{ who: string; list: SupportTicket[] } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [online, setOnline] = useState(false);
  const [offer, setOffer] = useState(false);
  const tickets = !who ? NONE : state?.who === who ? state.list : null;

  const load = useCallback(async () => {
    if (!enabled || !who) return;
    try {
      const list = await (uid ? api.listSupportTickets(false) : api.supportGuestList(who));
      setState({ who, list });
      setError(null);
    } catch (e) {
      setError(e);
    }
  }, [uid, who, enabled]);

  // живые обновления + опрос как запасной путь (чаще, когда чат открыт); скрытая вкладка не опрашивает
  useEffect(() => {
    if (!enabled) return;
    setError(null);
    void load();
    const tick = () => visible() && void load();
    const off = uid ? api.subscribeSupport(() => void load()) : () => {};
    const i = setInterval(tick, active ? 5000 : 30000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      off();
      clearInterval(i);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [uid, active, enabled, load]);

  useEffect(() => {
    if (!active || !enabled) return;
    const check = () => visible() && void api.supportStatus().then((s) => setOnline(s.online), () => setOnline(false));
    check();
    const i = setInterval(check, 30000);
    return () => clearInterval(i);
  }, [active, enabled]);

  const forgetGuest = () => {
    saveGuest(null);
    setGuest(null);
    setOffer(false);
  };

  // писал гостем, потом вошёл: свой адрес — переносим диалоги сразу, другой — сначала спросим (браузер мог быть общим)
  const mail = session?.email?.toLowerCase();
  useEffect(() => {
    setOffer(false);
    if (!enabled || !uid || !guest || guest.skip === uid) return;
    let alive = true;
    void (async () => {
      const mine = guest.email === mail;
      const moved = await api.supportClaimGuest(mine ? guest.token : null);
      // на базе без миграции 0023 (null) перенести нельзя: не предлагаем, но и токен не выбрасываем
      const rest = moved ? [] : await api.supportGuestList(guest.token);
      if (!alive) return;
      if (!rest.length) forgetGuest();
      else if (!mine && moved !== null) setOffer(true);
      if (moved) void load();
    })().catch(() => {});
    return () => {
      alive = false;
    };
  }, [uid, mail, guest, enabled]); // eslint-disable-line react-hooks/exhaustive-deps

  /** ответ на вопрос, перенести ли диалог гостя в аккаунт; false — сервер не перенёс */
  const claim = async (yes: boolean): Promise<boolean> => {
    if (!guest || !uid) return true;
    if (!yes) {
      const g = { ...guest, skip: uid };
      saveGuest(g);
      setGuest(g);
      return true;
    }
    if (!(await api.supportClaimGuest(guest.token))) return false;
    forgetGuest();
    await load();
    return true;
  };

  // текущий диалог: последний открытый (или последний вообще)
  const current = useMemo(() => {
    const list = tickets ?? [];
    return list.find((t) => t.status !== 'closed') ?? list[0] ?? null;
  }, [tickets]);

  /**
   * newGuest — адрес, введённый сейчас: с ним начинается новый диалог, у начатого адрес на сервере не меняется.
   * fresh — игрок попросил новый диалог, даже если есть другой открытый
   */
  const send = async (body: string, newGuest: SupportGuest | null, fresh = false) => {
    const g = uid ? null : (newGuest ?? guest);
    await api.supportChatSend(body, !fresh && !newGuest && current && current.status !== 'closed' ? current.id : null, g && { email: g.email, token: g.token });
    // адрес запоминаем только после удачной отправки: опечатку можно исправить
    if (g && newGuest) {
      saveGuest(g);
      setGuest(g);
    }
    // сообщение уже ушло: если не прочитался список, это не повод отправлять его ещё раз
    try {
      const list = await (g ? api.supportGuestList(g.token) : api.listSupportTickets(false));
      setState({ who: g?.token ?? who, list });
    } catch (e) {
      setError(e);
    }
  };

  const close = async () => {
    if (!current) return;
    if (uid) await api.closeSupportTicket(current.id);
    else if (guest) await api.supportGuestClose(guest.token, current.id);
    await load();
  };

  return { session, guest: uid ? null : guest, offer: offer ? guest : null, claim, tickets, error, current, online, send, close, reload: load };
}
const NONE: SupportTicket[] = [];

/** Окно диалога: используется во всплывающем чате и на странице «Поддержка» */
export function ChatView({ chat, inline, onClose }: { chat: ReturnType<typeof useSupportChat>; inline?: boolean; onClose?: () => void }) {
  const { club, toast, fail } = useApp();
  const { hasProAccess } = useSubscription();
  const [text, setDraft] = useState(readDraft);
  const setText = (v: string) => {
    setDraft(v);
    saveDraft(v);
  };
  const [email, setEmail] = useState('');
  /** гость меняет адрес для ответа */
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState(false);
  /** почему не ушло сообщение и в каком диалоге: всплывающее сообщение на телефоне закрыло бы поле ввода */
  const [refused, setRefused] = useState<{ at?: string; text: string; full: boolean } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const t = fresh ? null : chat.current;
  const problem = refused?.at === t?.id ? refused : null;
  const closed = t?.status === 'closed';
  const needEmail = !chat.session && (!chat.guest || editing);
  const address = email.trim().toLowerCase();
  const emailOk = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address);
  // история ещё не пришла: отправить сейчас — значит начать второй диалог рядом с первым
  const waiting = !chat.tickets && !chat.error;
  const canSend = !!text.trim() && !busy && !waiting && (!needEmail || emailOk);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
    if (t) markRead(t);
  }, [t?.messages.length, t?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async () => {
    if (!canSend) return;
    setBusy(true);
    setRefused(null);
    try {
      // токен прежний: старый диалог гостя остаётся в этом браузере
      const changed = needEmail && address !== chat.guest?.email;
      await chat.send(text, changed ? { email: address, token: chat.guest?.token ?? uuid() } : null, fresh);
      setText('');
      setEditing(false);
      setFresh(false);
    } catch (e) {
      setRefused({ at: t?.id, text: errorText(e, !!club?.is_admin), full: e instanceof Error && e.message.includes('SUPPORT_DIALOG_FULL') });
    } finally {
      setBusy(false);
    }
  };
  /** действие с кнопкой: пока идёт, повторное нажатие не считается */
  const act = async (fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter, которым подтверждают иероглиф, сообщение не отправляет
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    }
  };

  const topics = [tt('Не приходит письмо для входа'), tt('Вопрос по подписке и оплате'), tt('Вопрос по выплате'), tt('Прогнозы и очки')];

  return (
    <div className={clsx('flex min-h-0 flex-col', inline ? 'chat-inline h-[min(620px,calc(100dvh-220px))] rounded-md border border-line bg-carbon max-md:h-[max(320px,calc(100dvh-304px))]' : 'h-full')}>
      {/* шапка */}
      <div className="flex shrink-0 items-center gap-2.5 border-b border-line px-3.5 py-2.5">
        <span className="relative grid h-9 w-9 shrink-0 place-items-center rounded-sm border border-gold/40 bg-gold/10 text-gold">
          <HeadsetIcon />
          <span className={clsx('absolute -bottom-0.5 -end-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#0f141c]', chat.online ? 'bg-emerald' : 'bg-mute')} />
        </span>
        <div className="min-w-0 flex-1 leading-tight">
          <div className="flex items-center gap-1.5 font-display text-[15px] font-semibold uppercase tracking-[0.03em] text-white">
            {tt('Поддержка EZPick')}
            {hasProAccess && <ProBadge />}
          </div>
          <div className={clsx('truncate text-[12px]', chat.online ? 'text-emerald' : 'text-fog')}>
            {chat.online ? tt('Оператор онлайн · ответим за пару минут') : tt('Оператор офлайн · ответим здесь и на почту')}
          </div>
        </div>
        {t && !closed && (
          <button type="button" disabled={busy} onClick={() => void act(chat.close)} className="min-h-8 shrink-0 px-1 text-[12px] text-mute underline-offset-2 hover:text-fog hover:underline">
            {tt('Завершить')}
          </button>
        )}
        {onClose && (
          <button type="button" onClick={onClose} className="grid h-8 w-8 shrink-0 place-items-center rounded-sm text-mute hover:bg-white/[0.05] hover:text-white" aria-label={tt('Закрыть чат поддержки')}>
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        )}
      </div>

      {/* сообщения; на странице прокрутка идёт дальше, к полю ввода, а страницу под всплывающим окном двигать нельзя */}
      <div ref={listRef} className={clsx('min-h-0 flex-1 space-y-2 overflow-y-auto px-3.5 py-3', !inline && 'overscroll-contain')}>
        <Bubble staff time={null} label={tt('Поддержка')}>
          {tt('Здравствуйте! Опишите вопрос — оператор ответит прямо в этом окне.')}
          {hasProAccess && <span className="mt-1 block text-[12px] text-emerald">{tt('У вас Pro — обращение попадёт в приоритетную очередь.')}</span>}
        </Bubble>
        {chat.offer && (
          <div className="rounded-md border border-sky/40 bg-sky/10 px-3 py-2.5 text-[13px] leading-snug text-fog">
            {tt('В этом браузере есть диалог гостя {email}. Перенести его в ваш аккаунт?', { email: chat.offer.email })}
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" loading={busy} onClick={() => void act(async () => (await chat.claim(true)) || toast(tt('Диалог не перенёсся — попробуйте позже'), 'error'))}>{tt('Перенести')}</Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void chat.claim(false)}>{tt('Это не мой')}</Button>
            </div>
          </div>
        )}
        {!chat.tickets && (chat.error ? <LoadError error={chat.error} retry={chat.reload} title={tt('Переписка не загрузилась')} /> : <Loader />)}
        {!t && !waiting && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {topics.map((x) => (
              <button key={x} type="button" onClick={() => setText(x)} className="rounded-full border border-line px-2.5 py-1 text-[12px] text-fog transition-colors hover:border-gold/50 hover:text-white">
                {x}
              </button>
            ))}
          </div>
        )}
        {t?.messages.map((m) => (
          <Bubble key={m.id} staff={m.is_staff} time={m.created_at} label={m.is_staff ? tt('Оператор') : tt('Вы')}>
            {m.body}
          </Bubble>
        ))}
        {t && !closed && t.messages.length > 0 && !t.messages[t.messages.length - 1].is_staff && (
          <p className="pt-1 text-center text-[11px] text-mute">
            {chat.online ? tt('Сообщение доставлено — оператор скоро ответит') : tt('Сообщение доставлено — ответим, как только оператор будет на линии')}
          </p>
        )}
        {closed && (
          <div className="pt-1 text-center">
            <p className="text-[12px] text-mute">{tt('Диалог завершён.')}</p>
            <button type="button" onClick={() => setFresh(true)} className="mt-1 text-[12px] font-semibold text-gold hover:underline">
              {tt('Начать новый диалог')}
            </button>
          </div>
        )}
      </div>

      {/* ввод */}
      {!closed && (
        <div className="shrink-0 space-y-1.5 border-t border-line p-2.5">
          {problem && (
            <div role="alert" className="rounded border border-ruby/40 bg-ruby/10 px-3 py-2 text-[13px] leading-snug text-red-200">
              {problem.text}
              {problem.full && (
                // набранный текст остаётся в поле
                <Button size="sm" variant="outline" className="mt-2 flex" loading={busy} onClick={() => void act(async () => { await chat.close(); setFresh(true); })}>
                  {tt('Начать новый диалог')}
                </Button>
              )}
            </div>
          )}
          {!chat.session && chat.guest && !editing && (
            <p className="flex flex-wrap items-center gap-x-2 text-[12px] text-fog">
              <span className="min-w-0 break-all">{tt('Ответим и на {email}', { email: chat.guest.email })}</span>
              <button type="button" className="min-h-8 text-sky underline-offset-2 hover:underline" onClick={() => { setEmail(chat.guest?.email ?? ''); setEditing(true); }}>{tt('изменить')}</button>
            </p>
          )}
          {editing && (
            <p className="flex flex-wrap items-center gap-x-2 text-[12px] text-fog">
              {t ? tt('С новым адресом начнётся новый диалог.') : tt('Новый адрес для ответа')}
              <button type="button" className="min-h-8 text-sky underline-offset-2 hover:underline" onClick={() => setEditing(false)}>{tt('не менять')}</button>
            </p>
          )}
          {needEmail && (
            <input
              className="field h-10 py-1.5"
              type="email"
              autoComplete="email"
              placeholder={tt('Ваш e-mail для ответа')}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-label="E-mail"
            />
          )}
          <div className="flex items-end gap-2">
            <textarea
              className="field max-h-32 min-h-[44px] flex-1 resize-none py-2.5"
              rows={1}
              maxLength={4000}
              placeholder={tt('Напишите сообщение…')}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={onKey}
              aria-label={tt('Сообщение')}
            />
            <button
              type="button"
              onClick={() => void submit()}
              disabled={!canSend}
              className="grid h-11 w-11 press shrink-0 place-items-center rounded-sm bg-gold text-ink disabled:bg-steel disabled:text-mute"
              aria-label={tt('Отправить')}
            >
              <svg viewBox="0 0 24 24" className="h-5 w-5 rtl:-scale-x-100" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
                <path d="M4 12 20 4l-5 16-3.5-6.5Z" />
                <path d="m11.5 13.5 3-3" />
              </svg>
            </button>
          </div>
          <p className="text-[11px] text-mute">{tt('Enter — отправить · Shift+Enter — новая строка')}</p>
        </div>
      )}
    </div>
  );
}

function Bubble({ staff, time: at, label, children }: { staff?: boolean; time: string | null; label: string; children: React.ReactNode }) {
  return (
    <div className={clsx('flex', staff ? 'justify-start' : 'justify-end')}>
      <div className={clsx('max-w-[86%] rounded-lg px-3 py-2 text-[13px] leading-relaxed', staff ? 'rounded-ss-sm border border-white/[0.06] bg-[#161d2b] text-fog' : 'rounded-se-sm bg-gold/15 text-white')}>
        <div className={clsx('mb-0.5 text-[12px] font-semibold', staff ? 'text-gold' : 'text-amber-200/70')}>
          {label}
          {at && <span className="num ms-1.5 font-normal normal-case tracking-normal text-mute">{time(at)}</span>}
        </div>
        <div className="whitespace-pre-wrap break-words">{children}</div>
      </div>
    </div>
  );
}

/** Плавающая кнопка чата на всех страницах сайта */
export function SupportChatWidget() {
  const { pathname, search } = useLocation();
  const phone = useMediaQuery('(max-width: 1023px)');
  // на турнире без правой колонки и на низком экране кнопка чата легла бы на «Зафиксировать»; поддержка есть в подвале
  const tight = useMediaQuery('(max-width: 1279px), (max-height: 959px)');
  const [opened, setOpen] = useState(false);
  // на странице «Поддержка» и во вкладке профиля чат уже открыт: кнопка не нужна, второй опрос тоже
  const here = /\/support\/?$/.test(pathname) || (/\/account\/?$/.test(pathname) && new URLSearchParams(search).get('tab') === 'support');
  const open = opened && !here;
  const chat = useSupportChat(open, !here);
  const box = useDialog(open, () => setOpen(false), phone);
  // пока видна плашка cookie, кнопка чата поднимается над ней (не перекрывает «Принять все»)
  const [banner, setBanner] = useState(() => !readConsent());
  useEffect(() => {
    const saved = () => setBanner(false);
    const reopened = () => setBanner(true);
    window.addEventListener('pickem:consent-saved', saved);
    window.addEventListener('pickem:consent', reopened);
    return () => {
      window.removeEventListener('pickem:consent-saved', saved);
      window.removeEventListener('pickem:consent', reopened);
    };
  }, []);
  const unread = open ? 0 : unreadOf(chat.current);

  if (here) return null;
  // на телефоне кнопка закрывала бы «Зафиксировать» и условия продления — там поддержка доступна из футера
  if (!open && ((tight && /\/tournaments\/[^/]+\/?$/.test(pathname)) || (phone && /\/(club|payment)\/?$/.test(pathname)))) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={clsx(
          'fixed z-50 grid h-12 w-12 place-items-center rounded-full border border-gold/50 bg-[#141a24] text-gold press shadow-[0_8px_24px_rgb(0_0_0/0.5)] hover:border-gold',
          phone
            ? banner
              ? 'bottom-[calc(210px+env(safe-area-inset-bottom))] end-3'
              : 'bottom-[calc(100px+env(safe-area-inset-bottom))] end-3'
            : banner
              ? 'bottom-[120px] end-5'
              : 'bottom-12 end-5',
          open && phone && 'hidden',
        )}
        aria-label={open ? tt('Закрыть чат поддержки') : tt('Открыть чат поддержки')}
        aria-expanded={open}
      >
        {open ? (
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        ) : (
          <HeadsetIcon className="h-[22px] w-[22px]" />
        )}
        {unread > 0 && (
          <span className="num absolute -end-0.5 -top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-ruby px-1 text-[11px] font-bold text-white">{unread}</span>
        )}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, transform: 'translateY(12px) scale(0.98)' }}
            animate={{ opacity: 1, transform: 'translateY(0px) scale(1)' }}
            exit={{ opacity: 0, transform: 'translateY(8px) scale(0.98)', transition: { duration: 0.12 } }}
            transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
            ref={box}
            tabIndex={-1}
            style={{ transformOrigin: 'bottom right' }}
            className={clsx(
              'fixed z-50 overflow-hidden outline-none border border-line bg-[#0f141c] shadow-[0_16px_48px_rgb(0_0_0/0.6)]',
              phone ? 'inset-0 pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)]' : 'bottom-[108px] end-5 h-[min(560px,calc(100dvh-140px))] w-[380px] rounded-lg',
            )}
            role="dialog"
            aria-modal={phone}
            aria-label={tt('Чат поддержки')}
          >
            <ChatView chat={chat} onClose={() => setOpen(false)} />
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
