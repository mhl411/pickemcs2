import clsx from 'clsx';
import { useRef, useState, type FormEvent } from 'react';
import { rawApi as api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { Badge, Button, Empty, Field, Loaded, Panel, SectionTitle, Tabs } from '../components/ui';
import { Glyph } from '../components/icons';
import { errorText } from '../lib/errors';
import { ask, dateShort, dateTime, plural } from '../lib/format';
import type { AdminSignIn, SignInReason } from '../lib/types';
import { PlayerLink } from './PlayerDossier';
import { t as tt, tr } from '../i18n';

const REASON: Record<SignInReason, () => string> = {
  new_device: () => tt('новое устройство и новая сеть'),
  admin: () => tt('вход админа с нового места'),
  many_accounts: () => tt('много аккаунтов с одного адреса'),
  many_logins: () => tt('больше 5 входов за час'),
  banned: () => tt('вход заблокированного игрока'),
};

/** Безопасность админки: второй фактор этого админа и журнал входов */
export function AdminSecurity() {
  const { club } = useApp();
  return (
    <div className="space-y-3">
      <SectionTitle kicker={tt('Второй фактор и журнал входов')} title={tt('Безопасность')} />
      {/* до миграции 0023 сервер не проверяет второй фактор: подключать его ещё рано */}
      {club?.second_factor && <SecondFactor />}
      <SignIns />
    </div>
  );
}

// ------------------------------------------------------------------ второй фактор

/** Код из приложения. Подключённых приложений может быть несколько: пробуем код для каждого */
function CodeForm({ factors, submit, onDone }: { factors: string[]; submit: string; onDone: () => Promise<unknown> }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const input = useRef<HTMLInputElement>(null);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || code.length !== 6) return;
    setBusy(true);
    setError(null);
    let last: unknown = null;
    for (const id of factors) {
      try {
        await api.mfaVerify(id, code);
        last = null;
        break;
      } catch (err) {
        last = err;
      }
    }
    if (last) {
      setError(last);
      setCode('');
      input.current?.focus();
    } else await onDone();
    setBusy(false);
  };

  return (
    <form onSubmit={send} className="space-y-2">
      <Field label={tt('Код из приложения, 6 цифр')}>
        <input
          ref={input}
          className="field num max-w-44 text-lg tracking-[0.3em]"
          inputMode="numeric"
          autoComplete="one-time-code"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
        />
      </Field>
      {!!error && <p role="alert" className="text-sm text-red-300">{errorText(error)}</p>}
      <Button type="submit" loading={busy} disabled={code.length !== 6}>{submit}</Button>
    </form>
  );
}

const LostPhone = () => (
  <p className="text-xs text-mute">{tt('Потеряли телефон, а ключ не сохранили — код уже не получить. Фактор снимают только в Supabase: Authentication, Users, ваш аккаунт, кнопка Remove MFA factors.')}</p>
);

/** Вместо админки, пока в этом входе не введён код второго фактора. Остальной сайт работает как обычно */
export function SecondFactorGate() {
  const { refreshClub } = useApp();
  const factors = useAsync(() => api.mfaFactors(), []);
  return (
    <Panel corners className="mx-auto max-w-md space-y-3 p-5">
      <h2 className="font-display text-xl text-white">{tt('Введите код второго фактора')}</h2>
      <p className="text-sm text-fog">{tt('Админка открывается только с кодом из приложения на телефоне. Остальной сайт работает и без него.')}</p>
      <Loaded of={factors}>
        {(list) =>
          list.length ? (
            <CodeForm factors={list.map((f) => f.id)} submit={tt('Открыть админку')} onDone={refreshClub} />
          ) : (
            <p className="text-sm text-gold">{tt('Сервер ждёт код, но подключённого приложения не нашёл. Выйдите из аккаунта и войдите ещё раз.')}</p>
          )
        }
      </Loaded>
      <LostPhone />
    </Panel>
  );
}

/** Supabase отдаёт картинку строкой data:…, а может и голым SVG: вставляем только как адрес картинки, не как разметку */
const qrSrc = (qr: string) => (qr.startsWith('data:') ? qr : `data:image/svg+xml;utf-8,${encodeURIComponent(qr)}`);

function SecondFactor() {
  const { refreshClub, toast, fail } = useApp();
  const factors = useAsync(() => api.mfaFactors(), []);
  const [setup, setSetup] = useState<{ id: string; qr: string; secret: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(setup!.secret);
      toast(tt('Ключ скопирован'), 'info');
    } catch {
      toast(tt('Не скопировалось — выделите ключ и скопируйте вручную'), 'error');
    }
  };
  const remove = (ids: string[]) => {
    if (!ask(tt('Отключить второй фактор? Админку сможет открыть любой, кто войдёт в вашу почту.'))) return;
    void run(async () => {
      for (const id of ids) await api.mfaRemove(id);
      toast(tt('Второй фактор отключён'), 'info');
      await Promise.all([refreshClub(), factors.reload()]);
    });
  };

  return (
    <Panel corners className="p-4">
      <div className="label mb-2 text-gold">{tt('Второй фактор вашего аккаунта')}</div>
      <Loaded of={factors}>
        {(list) =>
          list.length ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="flex items-center gap-2 text-sm font-semibold text-emerald">
                  <Glyph name="check" className="h-4 w-4 shrink-0" />
                  {tt('Подключён {date}: при новом входе админка спросит код.', { date: dateShort(list[0].created_at) })}
                </p>
                <Button size="sm" variant="danger" loading={busy} onClick={() => remove(list.map((f) => f.id))}>{tt('Отключить')}</Button>
              </div>
              <LostPhone />
            </div>
          ) : setup ? (
            <div className="grid gap-4 md:grid-cols-[auto_minmax(0,1fr)]">
              <img src={qrSrc(setup.qr)} alt={tt('QR-код для приложения с кодами')} className="h-48 w-48 rounded bg-white p-2" />
              <div className="min-w-0 space-y-3 text-sm text-fog">
                <p>{tt('1. Откройте на телефоне приложение с кодами и отсканируйте QR-код. Если камеры нет, введите ключ вручную.')}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <code className="select-all break-all rounded border border-line bg-ink px-2 py-1.5 font-mono text-white">{setup.secret}</code>
                  <Button size="sm" variant="outline" onClick={copy}>{tt('Скопировать ключ')}</Button>
                </div>
                <p className="text-gold">{tt('Никому не показывайте QR-код и ключ. Сохраните ключ в надёжном месте: с ним можно подключить новый телефон.')}</p>
                <p>{tt('2. Введите код, который показывает приложение.')}</p>
                <CodeForm
                  factors={[setup.id]}
                  submit={tt('Подтвердить код')}
                  onDone={async () => {
                    toast(tt('Второй фактор подключён'), 'success');
                    await Promise.all([refreshClub(), factors.reload()]);
                    setSetup(null);
                  }}
                />
                <Button size="sm" variant="ghost" onClick={() => setSetup(null)}>{tt('Отмена')}</Button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="max-w-[75ch] text-sm text-fog">{tt('Сейчас для входа в админку хватает доступа к вашей почте. Со вторым фактором понадобится ещё код из приложения на телефоне (Google Authenticator, Microsoft Authenticator, Aegis, 1Password).')}</p>
              <Button loading={busy} onClick={() => run(async () => setSetup(await api.mfaEnroll()))}>{tt('Подключить второй фактор')}</Button>
              <LostPhone />
            </div>
          )
        }
      </Loaded>
    </Panel>
  );
}

// ------------------------------------------------------------------ журнал входов

function SignIns() {
  const [all, setAll] = useState(false);
  const q = useAsync(() => api.admin.signIns(all), [all]);
  return (
    <Panel className="p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="label text-gold">{tt('Журнал входов')}</div>
        {q.data && (
          <div className="flex flex-wrap items-center gap-2">
            <Badge>{tt('За сутки входов: {n}', { n: q.data.day_total })}</Badge>
            <Badge className={q.data.day_suspicious ? 'border-gold/40 bg-gold/10 text-gold' : undefined}>{tt('подозрительных: {n}', { n: q.data.day_suspicious })}</Badge>
            <Button size="sm" variant="ghost" loading={q.loading} onClick={() => void q.reload()}>{tt('Обновить')}</Button>
          </div>
        )}
      </div>
      <Loaded of={q}>
        {(d) =>
          !d ? (
            <p className="text-sm text-mute">{api.mode === 'demo' ? tt('В демо-режиме журнала и второго фактора нет.') : tt('Журнал и второй фактор заработают, когда в базе будет запущена миграция 0023.')}</p>
          ) : (
            <>
              {!d.enabled && <p className="mb-3 rounded border border-gold/40 bg-gold/10 px-3 py-2 text-sm text-gold">{tt('Входы сейчас не записываются: Supabase не разрешил базе следить за ними. Запустите миграцию 0023 в SQL Editor ещё раз.')}</p>}
              <Tabs<'marked' | 'all'>
                value={all ? 'all' : 'marked'}
                onChange={(k) => setAll(k === 'all')}
                items={[
                  { key: 'marked', label: tt('Подозрительные') },
                  { key: 'all', label: tt('Все входы') },
                ]}
              />
              {!d.rows.length ? (
                <div className="mt-3">
                  <Empty title={all ? tt('Входов пока нет') : tt('Подозрительных входов нет')} />
                </div>
              ) : (
                <ul className="divide-y divide-line/60">
                  {d.rows.map((r) => (
                    <SignInRow key={r.id} r={r} />
                  ))}
                </ul>
              )}
              {d.rows.length >= 100 && <p className="pt-2 text-xs text-mute">{tt('Показаны последние {n} {rows}.', { n: d.rows.length, rows: plural(d.rows.length, [tt('вход'), tt('входа'), tt('входов')]) })}</p>}
              <p className="mt-3 max-w-[90ch] text-xs text-mute">
                {tt('Отметка — повод проверить, а не доказательство: общий Wi-Fi и мобильный интернет дают одинаковый адрес. Много аккаунтов с одного адреса — сравните в досье реквизиты и Steam. Незнакомый вход админа — выйдите на всех устройствах в своём аккаунте и подключите второй фактор.')}
              </p>
            </>
          )
        }
      </Loaded>
    </Panel>
  );
}

function SignInRow({ r }: { r: AdminSignIn }) {
  return (
    <li className="grid gap-x-4 gap-y-0.5 py-2 text-[13px] sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:grid-cols-[130px_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1.2fr)] lg:items-center">
      <span className="num text-xs text-mute">{dateTime(r.at)}</span>
      <span className="min-w-0">
        <span className="flex flex-wrap items-center gap-x-2">
          <PlayerLink id={r.user_id} username={r.username} />
          {r.is_admin && <Badge className="border-gold/40 bg-gold/10 text-gold">{tt('админ')}</Badge>}
          {r.is_banned && <Badge className="border-ruby/50 bg-ruby/10 text-red-300">{tt('Заблокирован')}</Badge>}
        </span>
        {r.email && <span className="block truncate text-xs text-mute">{r.email}</span>}
      </span>
      <span className="min-w-0 text-fog">
        {r.device} <span className="num block break-all text-xs text-mute">{r.ip ?? tt('адрес неизвестен')}</span>
      </span>
      <span className={clsx('min-w-0', r.reasons.length ? 'text-gold' : 'text-mute')}>
        {r.reasons.length ? tr('Отмечен: {why}', { why: r.reasons.map((k) => REASON[k]?.() ?? k).join(', ') }) : tt('без отметок')}
      </span>
    </li>
  );
}
