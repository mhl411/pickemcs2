import clsx from 'clsx';
import { useState } from 'react';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { Button, Field, LoadError, Loader } from './ui';
import { ProBadge } from './pro';
import { dateTime } from '../lib/format';
import type { SupportTicket } from '../lib/types';
import { t as tt } from '../i18n';

const STATUS: Record<SupportTicket['status'], { label: () => string; cls: string }> = {
  open: { label: () => tt('Ждёт ответа'), cls: 'border-gold/40 text-gold' },
  answered: { label: () => tt('Есть ответ'), cls: 'border-emerald/40 text-emerald' },
  closed: { label: () => tt('Закрыто'), cls: 'border-line text-mute' },
};

/**
 * Техподдержка на сайте: переписка игрока с админом без e-mail.
 * staff — режим админки: очередь всех обращений (приоритетные Pro и открытые — первыми).
 */
export function SupportDesk({ staff, hideCreate }: { staff?: boolean; hideCreate?: boolean }) {
  const { session, toast, fail } = useApp();
  const list = useAsync(() => (session ? api.listSupportTickets(!!staff) : Promise.resolve([] as SupportTicket[])), [session?.userId, staff]);
  const [open, setOpen] = useState<string | null>(null);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setBusy(true);
    try {
      const r = await api.createSupportTicket(subject, body);
      toast(r.priority ? tt('Обращение отправлено — приоритетная поддержка Pro') : tt('Обращение отправлено. Ответ появится здесь.'), 'success');
      setSubject('');
      setBody('');
      await list.reload();
      setOpen(r.id);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const tickets = list.data ?? [];
  const waiting = tickets.filter((t) => t.status === 'open').length;

  return (
    <div className="space-y-3">
      {staff ? (
        <div className="flex items-center gap-2 text-[13px] text-fog">
          {tt('Ждут ответа:')} <b className="num text-white">{waiting}</b>
          <span className="text-mute">· {tt('приоритетные обращения Pro — первыми')}</span>
        </div>
      ) : hideCreate ? null : (
        <div className="space-y-2 rounded-md border border-line bg-carbon p-3">
          <div className="text-[15px] font-semibold text-white">{tt('Новое обращение')}</div>
          <Field label={tt('Тема')}>
            <input className="field" maxLength={120} value={subject} onChange={(e) => setSubject(e.target.value)} placeholder={tt('Например: не пришла ссылка для входа')} />
          </Field>
          <Field label={tt('Сообщение')}>
            <textarea className="field min-h-[88px] resize-y" maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)} />
          </Field>
          <div className="flex justify-end">
            <Button disabled={subject.trim().length < 3 || !body.trim()} loading={busy} onClick={create}>
              {tt('Отправить')}
            </Button>
          </div>
        </div>
      )}

      {!list.data ? (
        list.error ? <LoadError error={list.error} retry={list.reload} title={tt('Переписка не загрузилась')} /> : <Loader />
      ) : tickets.length === 0 ? (
        <p className="text-[13px] text-mute">{staff ? tt('Обращений пока нет.') : tt('Здесь появится переписка с поддержкой.')}</p>
      ) : (
        <div className="space-y-1.5">
          {tickets.map((t) => (
            <Ticket key={t.id} t={t} staff={!!staff} open={open === t.id} onToggle={() => setOpen(open === t.id ? null : t.id)} onChanged={() => void list.reload()} toast={toast} fail={fail} />
          ))}
        </div>
      )}
    </div>
  );
}

function Ticket({
  t,
  staff,
  open,
  onToggle,
  onChanged,
  toast,
  fail,
}: {
  t: SupportTicket;
  staff: boolean;
  open: boolean;
  onToggle: () => void;
  onChanged: () => void;
  toast: (m: string, tone?: 'success' | 'error' | 'info') => void;
  fail: (e: unknown) => void;
}) {
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const st = STATUS[t.status];

  const send = async () => {
    setBusy(true);
    try {
      await api.replySupportTicket(t.id, reply, staff);
      setReply('');
      toast(tt('Сообщение отправлено'), 'success');
      onChanged();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const close = async () => {
    try {
      await api.closeSupportTicket(t.id);
      onChanged();
    } catch (e) {
      fail(e);
    }
  };

  return (
    <div className={clsx('rounded-md border bg-carbon', t.priority && staff ? 'border-emerald/40' : 'border-line')}>
      <button type="button" onClick={onToggle} className="flex w-full flex-wrap items-center gap-x-2.5 gap-y-1 px-3 py-2 text-start" aria-expanded={open}>
        <span className={clsx('rounded-sm border px-1.5 py-px text-[11px] font-bold uppercase', st.cls)}>{st.label()}</span>
        {t.priority && <ProBadge />}
        <span className="min-w-0 flex-1 truncate font-semibold text-white">{t.subject}</span>
        {staff && <span className="text-[12px] text-fog">{t.username ?? '—'}</span>}
        <span className="num text-[11px] text-mute">{dateTime(t.updated_at)}</span>
      </button>
      {open && (
        <div className="space-y-2 border-t border-line px-3 py-2.5">
          {t.messages.map((m) => (
            <div key={m.id} className={clsx('max-w-[92%] rounded-md px-3 py-2 text-[13px] leading-relaxed', m.is_staff ? 'ms-auto bg-emerald/10 text-fog' : 'bg-white/[0.04] text-fog')}>
              <div className="mb-0.5 text-[11px] text-mute">
                {m.is_staff ? tt('Поддержка') : staff ? t.username ?? tt('Игрок') : tt('Вы')} · <span className="num">{dateTime(m.created_at)}</span>
              </div>
              <div className="whitespace-pre-wrap break-words">{m.body}</div>
            </div>
          ))}
          {t.status !== 'closed' ? (
            <div className="space-y-1.5">
              <textarea className="field min-h-[64px] resize-y" maxLength={4000} value={reply} onChange={(e) => setReply(e.target.value)} placeholder={staff ? tt('Ответ игроку') : tt('Дополнить обращение')} aria-label={tt('Сообщение')} />
              <div className="flex flex-wrap justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={close}>
                  {tt('Закрыть обращение')}
                </Button>
                <Button size="sm" disabled={!reply.trim()} loading={busy} onClick={send}>
                  {staff ? tt('Ответить') : tt('Отправить')}
                </Button>
              </div>
            </div>
          ) : (
            <p className="text-[12px] text-mute">{tt('Обращение закрыто. Если вопрос остался — создайте новое.')}</p>
          )}
        </div>
      )}
    </div>
  );
}
