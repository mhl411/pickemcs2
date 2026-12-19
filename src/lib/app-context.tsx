import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { api, type Session } from './api';
import { track } from '../analytics';

/** sign_up / login — один раз на свежий вход (по времени last_sign_in_at), без повторов при перезагрузке */
function trackAuth(s: Session | null) {
  if (!s?.lastSignInAt) return;
  const last = Date.parse(s.lastSignInAt);
  if (Date.now() - last > 120_000) return;
  const key = `pickem.auth.tracked.${s.userId}.${s.lastSignInAt}`;
  try {
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, '1');
  } catch {
    /* ignore */
  }
  const isNew = !!s.createdAt && Math.abs(last - Date.parse(s.createdAt)) < 60_000;
  track(isNew ? 'sign_up' : 'login', { method: 'email_link' });
}
import type { ClubInfo, SubscriptionState } from './types';
import { errorText } from './constants';
import { t as tt } from '../i18n';

type Tone = 'info' | 'success' | 'error';
interface Toast {
  id: number;
  text: string;
  tone: Tone;
}

interface AppState {
  session: Session | null;
  club: ClubInfo | null;
  /** состояние подписки (тариф free/base/pro, продление, страховки, лиги) — см. useSubscription */
  sub: SubscriptionState | null;
  ready: boolean;
  /** обновляет и клуб, и состояние подписки */
  refreshClub: () => Promise<void>;
  toast: (text: string, tone?: Tone) => void;
  fail: (err: unknown) => void;
}

const Ctx = createContext<AppState | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [club, setClub] = useState<ClubInfo | null>(null);
  const [sub, setSub] = useState<SubscriptionState | null>(null);
  const [ready, setReady] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);

  const refreshClub = useCallback(async () => {
    const [c, s] = await Promise.allSettled([api.getClub(), api.getMySubscription()]);
    setClub(c.status === 'fulfilled' ? c.value : null);
    setSub(s.status === 'fulfilled' ? s.value : null);
  }, []);

  useEffect(() => {
    let alive = true;
    void api.getSession().then(async (s) => {
      if (!alive) return;
      setSession(s);
      await refreshClub();
      setReady(true);
    });
    const off = api.onAuthChange((s) => {
      setSession(s);
      trackAuth(s);
      void refreshClub();
    });
    return () => {
      alive = false;
      off();
    };
  }, [refreshClub]);

  const toast = useCallback((text: string, tone: Tone = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4200);
  }, []);

  const fail = useCallback((err: unknown) => toast(errorText(err), 'error'), [toast]);

  const value = useMemo(() => ({ session, club, sub, ready, refreshClub, toast, fail }), [session, club, sub, ready, refreshClub, toast, fail]);

  return (
    <Ctx.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[100] flex flex-col items-center gap-2 safe-bottom px-4 sm:bottom-4 sm:items-end">
        <AnimatePresence>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              initial={{ opacity: 0, y: 16, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8 }}
              className={
                'pointer-events-auto w-full max-w-sm rounded-md border px-4 py-3 text-sm font-semibold shadow-2xl shadow-black/60 ' +
                (t.tone === 'error'
                  ? 'border-ruby/50 bg-[#2a1114] text-red-200'
                  : t.tone === 'success'
                    ? 'border-emerald/50 bg-[#0f2a22] text-emerald-200'
                    : 'border-line bg-carbon-2 text-fog')
              }
            >
              {t.text}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </Ctx.Provider>
  );
}

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error(tt('useApp вне AppProvider'));
  return v;
}
