import clsx from 'clsx';
import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useLocation } from 'react-router-dom';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useSubscription } from '../hooks/useSubscription';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { ProBadge } from './pro';
import { uuid } from '../lib/format';
import { readConsent } from '../analytics/consent';
import type { SupportGuest, SupportTicket } from '../lib/types';
import { t as tt } from '../i18n';

const GUEST_KEY = 'pickem.support.guest';
const READ_KEY = 'pickem.support.read';

function readGuest(): SupportGuest | null {
  try {
    const v = JSON.parse(localStorage.getItem(GUEST_KEY) ?? 'null') as SupportGuest | null;
    return v?.token && v.email ? v : null;
  } catch {
    return null;
  }
}
function saveGuest(g: SupportGuest) {
  try {
    localStorage.setItem(GUEST_KEY, JSON.stringify(g));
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

const time = (iso: string) => new Date(iso).toLocaleTimeString(document.documentElement.lang || undefined, { hour: '2-digit', minute: '2-digit' });

/** Состояние текущего диалога: игрок — по аккаунту, гость — по токену браузера */
export function useSupportChat(active: boolean) {
  const { session } = useApp();
  const [guest, setGuest] = useState<SupportGuest | null>(() => readGuest());
  const [tickets, setTickets] = useState<SupportTicket[] | null>(null);
  const [online, setOnline] = useState(false);

  const load = useCallback(async () => {
    try {
      const list = session ? await api.listSupportTickets(false) : guest ? await api.supportGuestList(guest.token) : [];
      setTickets(list);
    } catch {
      setTickets((x) => x ?? []);
    }
  }, [session, guest]);

  useEffect(() => {
    void load();
  }, [load]);

  // живые обновления + опрос как запасной путь (чаще, когда чат открыт)
  useEffect(() => {
    const off = session ? api.subscribeSupport(() => void load()) : () => {};
    const i = setInterval(() => void load(), active ? 5000 : 30000);
    return () => {
      off();
      clearInterval(i);
    };
  }, [session, active, load]);

  useEffect(() => {
    if (!active) return;
    const check = () => api.supportStatus().then((s) => setOnline(s.online), () => setOnline(false));
    void check();
    const i = setInterval(check, 30000);
    return () => clearInterval(i);
  }, [active]);

  // текущий диалог: последний открытый (или последний вообще)
  const current = useMemo(() => {
    const list = tickets ?? [];
    return list.find((t) => t.status !== 'closed') ?? list[0] ?? null;
  }, [tickets]);

  const send = async (body: string, newGuest?: SupportGuest | null) => {
    const g = session ? null : newGuest ?? guest;
    if (g && !guest) {
      saveGuest(g);
      setGuest(g);
    }
    const ticketId = current && current.status !== 'closed' ? current.id : null;
    const r = await api.supportChatSend(body, ticketId, g);
    const list = session ? await api.listSupportTickets(false) : g ? await api.supportGuestList(g.token) : [];
    setTickets(list);
    return r;
  };

  const close = async () => {
    if (!current) return;
    if (session) await api.closeSupportTicket(current.id);
    else if (guest) await api.supportGuestClose(guest.token, current.id);
    await load();
  };

  return { session, guest, tickets, current, online, send, close, reload: load };
}

/** Окно диалога: используется во всплывающем чате и на странице «Поддержка» */
export function ChatView({ chat, inline, onClose }: { chat: ReturnType<typeof useSupportChat>; inline?: boolean; onClose?: () => void }) {
  const { fail } = useApp();
  const { hasProAccess } = useSubscription();
  const [text, setText] = useState('');
  const [email, setEmail] = useState(chat.guest?.email ?? '');
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const t = fresh ? null : chat.current;
  const closed = t?.status === 'closed';
  const needEmail = !chat.session && !chat.guest;
  const emailOk = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim());

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
    if (t) markRead(t);
  }, [t?.messages.length, t?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async () => {
    if (!text.trim() || busy || (needEmail && !emailOk)) return;
    setBusy(true);
    try {
      await chat.send(text, needEmail ? { email: email.trim().toLowerCase(), token: uuid() } : null);
      setText('');
      setFresh(false);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submit();
    }
  };

  const topics = [tt('Не приходит письмо для входа'), tt('Вопрос по подписке и оплате'), tt('Вопрос по выплате'), tt('Прогнозы и очки')];

  return (
    <div className={clsx('flex min-h-0 flex-col', inline ? 'h-[min(620px,calc(100dvh-220px))] rounded-md border border-line bg-carbon max-md:h-[max(320px,calc(100dvh-304px))]' : 'h-full')}>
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
          <button type="button" onClick={() => void chat.close()} className="shrink-0 text-[11px] text-mute underline-offset-2 hover:text-fog hover:underline">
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

      {/* сообщения */}
      <div ref={listRef} className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain px-3.5 py-3">
        <Bubble staff time={null} label={tt('Поддержка')}>
          {tt('Здравствуйте! Опишите вопрос — оператор ответит прямо в этом окне.')}
          {hasProAccess && <span className="mt-1 block text-[12px] text-emerald">{tt('У вас Pro — обращение попадёт в приоритетную очередь.')}</span>}
        </Bubble>
        {!t && (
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
          {needEmail && (
            <input
              className="field h-10 py-1.5"
              type="email"
              autoComplete="email"
              placeholder={tt('Ваш e-mail — пришлём ответ и сюда, и на почту')}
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
              disabled={!text.trim() || busy || (needEmail && !emailOk)}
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
  const { pathname } = useLocation();
  const phone = useMediaQuery('(max-width: 1023px)');
  // на турнире без правой колонки и на низком экране кнопка чата легла бы на «Зафиксировать»; поддержка есть в подвале
  const tight = useMediaQuery('(max-width: 1279px), (max-height: 859px)');
  const [open, setOpen] = useState(false);
  const chat = useSupportChat(open);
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

  // на странице «Поддержка» чат уже открыт на всю страницу
  if (pathname.endsWith('/support')) return null;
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
              : 'bottom-[calc(66px+env(safe-area-inset-bottom))] end-3'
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
            style={{ transformOrigin: 'bottom right' }}
            className={clsx(
              'fixed z-50 overflow-hidden border border-line bg-[#0f141c] shadow-[0_16px_48px_rgb(0_0_0/0.6)]',
              phone ? 'inset-0 pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)]' : 'bottom-[108px] end-5 h-[min(560px,calc(100dvh-140px))] w-[380px] rounded-lg',
            )}
            role="dialog"
            aria-label={tt('Чат поддержки')}
          >
            <ChatView chat={chat} onClose={() => setOpen(false)} />
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
