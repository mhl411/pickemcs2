import clsx from 'clsx';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { rawApi as api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { Button, Field, LoadError, Loaded, Loader } from '../components/ui';
import { CheckMark, Glyph } from '../components/icons';
import { ProBadge } from '../components/pro';
import { ask, dateTime } from '../lib/format';
import type { SupportSettings, SupportTicket } from '../lib/types';
import { useDraft, useUnsaved } from './draft';
import { changes } from './tournaments/logic';
import { t as tt } from '../i18n';

const waiting = (t: SupportTicket) => t.status !== 'closed' && t.messages.length > 0 && !t.messages[t.messages.length - 1].is_staff;
/** В очереди у закрытого обращения только последнее сообщение: переписка — отдельным запросом */
const partial = (t: SupportTicket) => (t.messages_count ?? 0) > t.messages.length;

/**
 * Консоль оператора: очередь диалогов слева, переписка справа, ответы вживую.
 * Пока консоль открыта, оператор считается «на линии» (heartbeat раз в 30 с).
 */
export function AdminSupport() {
  const { fail, toast } = useApp();
  const [tickets, setTickets] = useState<SupportTicket[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [filter, setFilter] = useState<'waiting' | 'all'>('waiting');
  const [sel, setSel] = useState<string | null>(null);
  /** набранный ответ — у каждого диалога свой: общий уходил бы не тому игроку */
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const talkRef = useRef<HTMLDivElement>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const id = ++seq.current;
    try {
      const rows = await api.listSupportTickets(true);
      if (id !== seq.current) return;
      // очередь перечитывается каждые несколько секунд: уже загруженную переписку она не сворачивает
      setTickets((old) => rows.map((t) => {
        const was = partial(t) && old?.find((x) => x.id === t.id);
        return was && was.messages.length >= (t.messages_count ?? 0) ? { ...t, messages: was.messages } : t;
      }));
      setError(null);
    } catch (e) {
      if (id === seq.current) setError(e);
    }
  }, []);

  useEffect(() => {
    void load();
    // живые обновления работают — хватает сверки раз в 30 с; пока ни одного не пришло, спрашиваем чаще
    let live = false;
    let last = Date.now();
    const refresh = () => {
      last = Date.now();
      void load();
    };
    const off = api.subscribeSupport(() => {
      live = true;
      refresh();
    });
    const poll = setInterval(() => {
      if (!document.hidden && Date.now() - last >= (live ? 30_000 : 10_000)) refresh();
    }, 2000);
    const onShow = () => !document.hidden && refresh();
    document.addEventListener('visibilitychange', onShow);
    const beat = () => void api.supportHeartbeat().catch(() => {});
    beat();
    const hb = setInterval(beat, 30_000);
    return () => {
      off();
      document.removeEventListener('visibilitychange', onShow);
      clearInterval(poll);
      clearInterval(hb);
    };
  }, [load]);

  const all = tickets ?? [];
  const nWaiting = all.filter(waiting).length;
  const shown = filter === 'waiting' ? all.filter((t) => t.status !== 'closed') : all;
  const cur = useMemo(() => tickets?.find((t) => t.id === sel) ?? null, [tickets, sel]);
  const text = cur ? drafts[cur.id] ?? '' : '';
  useUnsaved(all.some((t) => t.status !== 'closed' && !!drafts[t.id]?.trim()));

  const lacks = !!cur && partial(cur);
  const talk = useAsync(async () => {
    const full = cur && lacks && (await api.getSupportTicket(cur.id));
    if (full) setTickets((rows) => rows?.map((t) => (t.id === full.id ? full : t)) ?? null);
  }, [cur?.id, lacks]);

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

  const setDraft = (id: string, v: string) => setDrafts((d) => ({ ...d, [id]: v }));
  const send = async () => {
    if (!cur || busy || !text.trim()) return;
    const { id } = cur;
    setBusy(true);
    setDraft(id, ''); // сразу: второй Enter не отправит то же самое ещё раз
    try {
      await api.replySupportTicket(id, text, true);
      await load();
    } catch (e) {
      setDrafts((d) => ({ ...d, [id]: text + (d[id] ? `\n${d[id]}` : '') }));
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };
  const close = async () => {
    if (!cur) return;
    if (!ask(text.trim() ? tt('Закрыть диалог? Набранный ответ не отправлен и пропадёт.') : tt('Закрыть диалог? Ответить в него уже будет нельзя.'))) return;
    try {
      await api.closeSupportTicket(cur.id);
      setDraft(cur.id, '');
      toast(tt('Диалог закрыт'), 'info');
      await load();
    } catch (e) {
      fail(e);
    }
  };
  const pick = (id: string) => {
    setSel(id);
    // на узком экране переписка под списком
    if (window.innerWidth < 1024) requestAnimationFrame(() => talkRef.current?.scrollIntoView({ block: 'start' }));
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1.5 rounded-sm border border-emerald/40 bg-emerald/10 px-2 py-1 text-[12px] font-semibold text-emerald">
          <span className="h-2 w-2 rounded-full bg-emerald" /> {tt('Вы на линии')}
        </span>
        <span className="text-[12px] text-mute">{tt('Пока эта страница открыта, игроки видят «Оператор онлайн».')}</span>
        <div className="flex gap-1 sm:ms-auto">
          {(['waiting', 'all'] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              aria-pressed={filter === f}
              className={clsx('min-h-9 rounded-sm border px-2.5 py-1 text-[12px] font-semibold', filter === f ? 'border-gold text-gold' : 'border-line text-mute')}
            >
              {f === 'waiting' ? tt('Открытые · ждут ответа: {n}', { n: nWaiting }) : tt('Все')}
            </button>
          ))}
        </div>
      </div>
      {!!error && tickets && (
        <p role="alert" className="flex items-center gap-2 text-[13px] text-red-300">
          <Glyph name="warn" className="h-4 w-4 shrink-0" />
          {tt('Обращения не обновляются: нет ответа от сервера. Пробуем снова сами.')}
        </p>
      )}

      {!tickets ? (
        error ? <LoadError error={error} retry={load} title={tt('Обращения не загрузились')} /> : <Loader />
      ) : (
        <div className="grid overflow-hidden rounded-md border border-line lg:min-h-[460px] lg:grid-cols-[320px_minmax(0,1fr)]">
          {/* очередь */}
          <div className="max-h-[320px] overflow-y-auto border-b border-line bg-[#0f141c] lg:max-h-[560px] lg:border-b-0 lg:border-e">
            {shown.length === 0 ? (
              <p className="p-4 text-[13px] text-mute">{tt('Обращений нет.')}</p>
            ) : (
              shown.map((t) => {
                const last = t.messages[t.messages.length - 1];
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => pick(t.id)}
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
                      {t.guest && <span className="rounded-sm border border-line px-1 text-[11px] text-mute">{tt('гость')}</span>}
                      <span className="num shrink-0 text-[11px] text-mute">{dateTime(t.updated_at)}</span>
                    </div>
                    <div className="mt-0.5 truncate text-[12px] text-fog">{t.subject}</div>
                    {sel !== t.id && drafts[t.id]?.trim() ? (
                      <div className="truncate text-[11px] text-gold">{tt('Черновик')}: {drafts[t.id]}</div>
                    ) : (
                      last && (
                        <div className="truncate text-[11px] text-mute">
                          {last.is_staff ? `${tt('Вы')}: ` : ''}
                          {last.body}
                        </div>
                      )
                    )}
                  </button>
                );
              })
            )}
          </div>

          {/* переписка */}
          <div ref={talkRef} className="flex min-h-0 min-w-0 scroll-mt-20 flex-col bg-[#11161F]">
            {!cur ? (
              <div className="grid flex-1 place-items-center p-6 text-center text-[13px] text-mute">{tt('Выберите диалог из списка. Ответ уйдёт игроку в чат и на почту.')}</div>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-3.5 py-2.5">
                  <span className="font-semibold text-white">{cur.username ?? '—'}</span>
                  {cur.priority && <ProBadge />}
                  {cur.email && <span className="min-w-0 select-all break-all text-[12px] text-fog">{cur.email}</span>}
                  <span className="text-[12px] text-mute">
                    {cur.guest ? tt('гость') : cur.plan} · {cur.source === 'chat' ? tt('онлайн-чат') : tt('форма')}
                  </span>
                  {cur.status !== 'closed' && (
                    <button type="button" onClick={() => void close()} className="ms-auto min-h-8 text-[12px] text-mute underline-offset-2 hover:text-fog hover:underline">
                      {tt('Закрыть диалог')}
                    </button>
                  )}
                </div>
                <div ref={listRef} className="max-h-[420px] min-h-[200px] flex-1 space-y-2 overflow-y-auto px-3.5 py-3 lg:min-h-[260px]">
                  {lacks && (talk.error ? <LoadError error={talk.error} retry={talk.reload} title={tt('Переписка не загрузилась, показано последнее сообщение')} /> : talk.loading && <Loader />)}
                  {cur.messages.map((m) => (
                    <div key={m.id} className={clsx('flex', m.is_staff ? 'justify-end' : 'justify-start')}>
                      <div className={clsx('max-w-[85%] rounded-md px-3 py-2 text-[13px] leading-relaxed', m.is_staff ? 'bg-emerald/15 text-white' : 'border border-white/[0.06] bg-[#161d2b] text-fog')}>
                        <div className="mb-0.5 text-[11px] font-semibold text-mute">
                          {m.is_staff ? tt('Поддержка') : cur.username ?? tt('Игрок')} <span className="num font-normal">{dateTime(m.created_at)}</span>
                        </div>
                        <div className="whitespace-pre-wrap [overflow-wrap:anywhere]">{m.body}</div>
                      </div>
                    </div>
                  ))}
                </div>
                {cur.status !== 'closed' ? (
                  <div className="flex flex-col gap-2 border-t border-line p-2.5 sm:flex-row sm:items-end">
                    <textarea
                      className="field max-h-40 min-h-[48px] flex-1 resize-y py-2.5"
                      maxLength={4000}
                      placeholder={tt('Ответ игроку · Enter — отправить, Shift+Enter — новая строка')}
                      value={text}
                      onChange={(e) => setDraft(cur.id, e.target.value)}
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

/** Почта для уведомлений, состояние ключа Resend и судьба последнего письма */
function MailSettings() {
  const { toast, fail } = useApp();
  const q = useAsync(() => api.admin.supportSettings(), []);
  const s = q.data;
  const row = { notify_email: s?.notify_email ?? '', notify_on: s?.notify_on ?? 'all' };
  const [f, set] = useDraft(row);
  const patch: Partial<SupportSettings> = changes(row, { ...f, notify_email: f.notify_email.trim() });
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      await api.admin.saveSupportSettings('notify_email' in patch ? { ...patch, notify_email: patch.notify_email || null } : patch);
      toast(tt('Настройки уведомлений сохранены'), 'success');
      await q.reload();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const ref = ((import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? '').match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1];
  const sqlUrl = ref ? `https://supabase.com/dashboard/project/${ref}/sql/new` : 'https://supabase.com/dashboard';

  return (
    <details className="rounded-md border border-line bg-[#121824] px-3.5 py-2.5" open={!!q.error || (!!s && (!s.notify_email || !s.resend_key || mailFailed(s.last_mail)))}>
      <summary className="cursor-pointer py-1 text-[13px] font-semibold text-white">{tt('Уведомления на почту')}</summary>
      <div className="mt-2.5">
        <Loaded of={q} title={tt('Настройки почты не загрузились')}>
          {(v) => (
            <div className="space-y-3">
              <fieldset disabled={busy} className="grid min-w-0 items-start gap-3 sm:grid-cols-[minmax(0,1fr)_240px_auto]">
                <Field label={tt('Куда присылать обращения')}>
                  <input className="field" type="email" autoComplete="email" maxLength={200} placeholder="you@gmail.com" value={f.notify_email} onChange={(e) => set({ notify_email: e.target.value })} />
                </Field>
                <Field label={tt('О чём присылать письма')}>
                  <select className="field h-[46px]" value={f.notify_on} onChange={(e) => set({ notify_on: e.target.value as SupportSettings['notify_on'] })}>
                    <option value="all">{tt('Обо всех сообщениях')}</option>
                    <option value="new">{tt('Только новые обращения')}</option>
                    <option value="off">{tt('Не присылать')}</option>
                  </select>
                </Field>
                <Button className="sm:mt-6" loading={busy} disabled={!Object.keys(patch).length} onClick={() => void save()}>{tt('Сохранить')}</Button>
              </fieldset>
              {/* так письма уходят после миграции 0023; раньше неё поля last_mail нет */}
              {v.last_mail !== undefined && <p className="max-w-[80ch] text-[12px] text-mute">{tt('Пока вы не ответили, по одному диалогу приходит не больше одного письма в 10 минут. Игрок получает ваш ответ на почту всегда, при любой настройке.')}</p>}
              <ul className="space-y-1 text-[12px]">
                <li className={clsx('flex items-center gap-2', v.resend_key ? 'text-emerald' : 'text-gold')}><CheckMark ok={v.resend_key} />{v.resend_key ? tt('Ключ Resend подключён') : tt('Ключ Resend не задан — письма не отправляются')}</li>
                <li className={clsx('flex items-center gap-2', v.pg_net ? 'text-emerald' : 'text-gold')}><CheckMark ok={v.pg_net} />{v.pg_net ? tt('Отправка из базы (pg_net) включена') : tt('Расширение pg_net не включено')}</li>
                {v.last_mail !== undefined && <LastMail m={v.last_mail} />}
              </ul>
              {(!v.resend_key || !v.pg_net) && (
                <div className="rounded border border-line bg-[#0f141c] p-3 text-[12px] leading-relaxed text-fog">
                  {tt('Один раз выполните в SQL-редакторе Supabase (ключ — из Resend → API Keys, его никому не отправляйте):')}
                  <pre className="mt-1.5 overflow-x-auto rounded bg-black/40 p-2 text-[11px] text-white">{`create extension if not exists pg_net;
select vault.create_secret('re_…', 'resend_api_key');`}</pre>
                  <a href={sqlUrl} target="_blank" rel="noreferrer" className="mt-1.5 inline-block text-gold hover:underline">
                    {tt('Открыть SQL-редактор →')}
                  </a>
                </div>
              )}
            </div>
          )}
        </Loaded>
      </div>
    </details>
  );
}

const mailFailed = (m: SupportSettings['last_mail']) => !!m && (!!m.error || (m.status != null && m.status >= 300));

function LastMail({ m }: { m: SupportSettings['last_mail'] }) {
  if (!m) return <li className="flex items-center gap-2 text-mute"><CheckMark ok={false} />{tt('Писем ещё не отправляли')}</li>;
  const who = m.kind === 'player' ? tt('игроку') : tt('вам');
  const at = dateTime(m.at);
  if (mailFailed(m))
    return (
      <li className="flex items-start gap-2 text-red-300">
        <Glyph name="warn" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span className="min-w-0 [overflow-wrap:anywhere]">{tt('Последнее письмо ({who}, {at}) не ушло: {why}', { who, at, why: [m.status, m.error].filter(Boolean).join(' ') })}</span>
      </li>
    );
  if (m.status == null) return <li className="flex items-center gap-2 text-mute"><CheckMark ok={false} />{tt('Последнее письмо ({who}, {at}): ответа почтового сервиса нет. Он хранится около 6 часов.', { who, at })}</li>;
  return <li className="flex items-center gap-2 text-emerald"><CheckMark ok />{tt('Последнее письмо ({who}, {at}): почтовый сервис принял', { who, at })}</li>;
}
