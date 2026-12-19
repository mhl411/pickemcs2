import clsx from 'clsx';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { Button, Field, Loader } from '../components/ui';
import { ProBadge } from '../components/pro';
import { dateTime } from '../lib/format';
import type { SupportSettings, SupportTicket } from '../lib/types';
import { t as tt } from '../i18n';

const waiting = (t: SupportTicket) => t.status !== 'closed' && t.messages.length > 0 && !t.messages[t.messages.length - 1].is_staff;

/**
 * Консоль оператора: очередь диалогов слева, переписка справа, ответы вживую.
 * Пока консоль открыта, оператор считается «на линии» (heartbeat раз в 30 с).
 */
export function AdminSupport() {
  const { fail, toast } = useApp();
  const [tickets, setTickets] = useState<SupportTicket[] | null>(null);
  const [filter, setFilter] = useState<'waiting' | 'all'>('waiting');
  const [sel, setSel] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      setTickets(await api.listSupportTickets(true));
    } catch (e) {
      setTickets((x) => x ?? []);
      fail(e);
    }
  }, [fail]);

  useEffect(() => {
    void load();
    const off = api.subscribeSupport(() => void load());
    const poll = setInterval(() => void load(), 5000);
    const beat = () => void api.supportHeartbeat().catch(() => {});
    beat();
    const hb = setInterval(beat, 30000);
    return () => {
      off();
      clearInterval(poll);
      clearInterval(hb);
    };
  }, [load]);

  const all = tickets ?? [];
  const nWaiting = all.filter(waiting).length;
  const shown = filter === 'waiting' ? all.filter((t) => t.status !== 'closed') : all;
  const cur = useMemo(() => all.find((t) => t.id === sel) ?? null, [all, sel]);

  // счётчик ожидающих — в заголовке вкладки браузера
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\)\s/, '');
    document.title = nWaiting ? `(${nWaiting}) ${base}` : base;
    return () => {
      document.title = document.title.replace(/^\(\d+\)\s/, '');
    };
  }, [nWaiting]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [cur?.id, cur?.messages.length]);

  const send = async () => {
    if (!cur || !text.trim()) return;
    setBusy(true);
    try {
      await api.replySupportTicket(cur.id, text, true);
      setText('');
      await load();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void send();
    }
  };
  const close = async () => {
    if (!cur) return;
    try {
      await api.closeSupportTicket(cur.id);
      toast(tt('Диалог закрыт'), 'info');
      await load();
    } catch (e) {
      fail(e);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1.5 rounded-sm border border-emerald/40 bg-emerald/10 px-2 py-1 text-[12px] font-semibold text-emerald">
          <span className="h-2 w-2 animate-pulse rounded-full bg-emerald" /> {tt('Вы на линии')}
        </span>
        <span className="text-[12px] text-mute">{tt('Пока эта страница открыта, игроки видят «Оператор онлайн».')}</span>
        <div className="ms-auto flex gap-1">
          {(['waiting', 'all'] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={clsx('rounded-sm border px-2.5 py-1 text-[12px] font-semibold', filter === f ? 'border-gold text-gold' : 'border-line text-mute')}
            >
              {f === 'waiting' ? tt('Открытые · ждут ответа: {n}', { n: nWaiting }) : tt('Все')}
            </button>
          ))}
        </div>
      </div>

      {!tickets ? (
        <Loader />
      ) : (
        <div className="grid min-h-[460px] overflow-hidden rounded-md border border-line lg:grid-cols-[320px_minmax(0,1fr)]">
          {/* очередь */}
          <div className="max-h-[560px] overflow-y-auto border-b border-line bg-[#0f141c] lg:border-b-0 lg:border-e">
            {shown.length === 0 ? (
              <p className="p-4 text-[13px] text-mute">{tt('Обращений нет.')}</p>
            ) : (
              shown.map((t) => {
                const last = t.messages[t.messages.length - 1];
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setSel(t.id)}
                    className={clsx(
                      'block w-full border-b border-line/60 border-s-2 px-3 py-2.5 text-start transition-colors',
                      sel === t.id ? 'bg-white/[0.05]' : 'hover:bg-white/[0.03]',
                      waiting(t) ? 'border-s-gold' : 'border-s-transparent',
                    )}
                  >
                    <div className="flex items-center gap-1.5">
                      <span className={clsx('h-2 w-2 shrink-0 rounded-full', waiting(t) ? 'bg-gold' : t.status === 'closed' ? 'bg-mute' : 'bg-emerald')} />
                      <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-white">{t.username ?? '—'}</span>
                      {t.priority && <ProBadge />}
                      {t.guest && <span className="rounded-sm border border-line px-1 text-[9px] uppercase text-mute">{tt('гость')}</span>}
                      <span className="num shrink-0 text-[10px] text-mute">{dateTime(t.updated_at)}</span>
                    </div>
                    <div className="mt-0.5 truncate text-[12px] text-fog">{t.subject}</div>
                    {last && (
                      <div className="truncate text-[11px] text-mute">
                        {last.is_staff ? `${tt('Вы')}: ` : ''}
                        {last.body}
                      </div>
                    )}
                  </button>
                );
              })
            )}
          </div>

          {/* переписка */}
          <div className="flex min-h-0 flex-col bg-[#11161F]">
            {!cur ? (
              <div className="grid flex-1 place-items-center p-6 text-center text-[13px] text-mute">{tt('Выберите диалог слева. Ответ уйдёт игроку в чат и на почту.')}</div>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-3.5 py-2.5">
                  <span className="font-semibold text-white">{cur.username ?? '—'}</span>
                  {cur.priority && <ProBadge />}
                  {cur.email && <span className="select-all text-[12px] text-fog">{cur.email}</span>}
                  <span className="text-[11px] text-mute">
                    {cur.guest ? tt('гость') : cur.plan} · {cur.source === 'chat' ? tt('онлайн-чат') : tt('форма')}
                  </span>
                  {cur.status !== 'closed' && (
                    <button type="button" onClick={() => void close()} className="ms-auto text-[12px] text-mute underline-offset-2 hover:text-fog hover:underline">
                      {tt('Закрыть диалог')}
                    </button>
                  )}
                </div>
                <div ref={listRef} className="max-h-[420px] min-h-[260px] flex-1 space-y-2 overflow-y-auto px-3.5 py-3">
                  {cur.messages.map((m) => (
                    <div key={m.id} className={clsx('flex', m.is_staff ? 'justify-end' : 'justify-start')}>
                      <div className={clsx('max-w-[80%] rounded-lg px-3 py-2 text-[13px] leading-relaxed', m.is_staff ? 'bg-emerald/15 text-white' : 'border border-white/[0.06] bg-[#161d2b] text-fog')}>
                        <div className="mb-0.5 text-[10px] font-bold uppercase tracking-[0.1em] text-mute">
                          {m.is_staff ? tt('Поддержка') : cur.username ?? tt('Игрок')} <span className="num font-normal normal-case">{dateTime(m.created_at)}</span>
                        </div>
                        <div className="whitespace-pre-wrap break-words">{m.body}</div>
                      </div>
                    </div>
                  ))}
                </div>
                {cur.status !== 'closed' ? (
                  <div className="flex items-end gap-2 border-t border-line p-2.5">
                    <textarea
                      className="field max-h-40 min-h-[48px] flex-1 resize-y py-2.5"
                      maxLength={4000}
                      placeholder={tt('Ответ игроку · Enter — отправить, Shift+Enter — новая строка')}
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      onKeyDown={onKey}
                      aria-label={tt('Ответ игроку')}
                    />
                    <Button disabled={!text.trim()} loading={busy} onClick={() => void send()}>
                      {tt('Ответить')}
                    </Button>
                  </div>
                ) : (
                  <p className="border-t border-line p-3 text-[12px] text-mute">{tt('Диалог закрыт.')}</p>
                )}
              </>
            )}
          </div>
        </div>
      )}

      <MailSettings />
    </div>
  );
}

/** Почта для уведомлений и состояние ключа Resend */
function MailSettings() {
  const { toast, fail } = useApp();
  const [s, setS] = useState<SupportSettings | null>(null);
  const [email, setEmail] = useState('');
  const [on, setOn] = useState<SupportSettings['notify_on']>('all');

  useEffect(() => {
    api.admin.supportSettings().then(
      (v) => {
        setS(v);
        setEmail(v.notify_email ?? '');
        setOn(v.notify_on);
      },
      () => setS(null),
    );
  }, []);

  const save = async () => {
    try {
      await api.admin.saveSupportSettings({ notify_email: email.trim() || null, notify_on: on });
      toast(tt('Настройки уведомлений сохранены'), 'success');
    } catch (e) {
      fail(e);
    }
  };

  const ref = ((import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? '').match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1];
  const sqlUrl = ref ? `https://supabase.com/dashboard/project/${ref}/sql/new` : 'https://supabase.com/dashboard';

  return (
    <details className="rounded-md border border-line bg-[#121824] px-3.5 py-2.5" open={!!s && (!s.notify_email || !s.resend_key)}>
      <summary className="cursor-pointer text-[13px] font-semibold text-white">{tt('Уведомления на почту')}</summary>
      {!s ? (
        <Loader />
      ) : (
        <div className="mt-2.5 space-y-3">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_220px_auto] sm:items-end">
            <Field label={tt('Куда присылать обращения')}>
              <input className="field" type="email" placeholder="you@gmail.com" value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <Field label={tt('Что присылать')}>
              <select className="field" value={on} onChange={(e) => setOn(e.target.value as SupportSettings['notify_on'])}>
                <option value="all">{tt('Каждое сообщение игрока')}</option>
                <option value="new">{tt('Только новые обращения')}</option>
                <option value="off">{tt('Не присылать')}</option>
              </select>
            </Field>
            <Button onClick={() => void save()}>{tt('Сохранить')}</Button>
          </div>
          <ul className="space-y-1 text-[12px]">
            <li className={s.resend_key ? 'text-emerald' : 'text-gold'}>{s.resend_key ? tt('✓ Ключ Resend подключён') : tt('✗ Ключ Resend не задан — письма не отправляются')}</li>
            <li className={s.pg_net ? 'text-emerald' : 'text-gold'}>{s.pg_net ? tt('✓ Отправка из базы (pg_net) включена') : tt('✗ Расширение pg_net не включено')}</li>
          </ul>
          {(!s.resend_key || !s.pg_net) && (
            <div className="rounded border border-line bg-[#0f141c] p-3 text-[12px] leading-relaxed text-fog">
              {tt('Один раз выполните в SQL-редакторе Supabase (ключ — из Resend → API Keys, его никому не отправляйте):')}
              <pre className="mt-1.5 overflow-x-auto rounded bg-black/40 p-2 text-[11px] text-white">{`create extension if not exists pg_net;
select vault.create_secret('re_ВАШ_КЛЮЧ', 'resend_api_key');`}</pre>
              <a href={sqlUrl} target="_blank" rel="noreferrer" className="mt-1.5 inline-block text-gold hover:underline">
                {tt('Открыть SQL-редактор →')}
              </a>
            </div>
          )}
        </div>
      )}
    </details>
  );
}
