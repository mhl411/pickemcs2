import clsx from 'clsx';
import { useState } from 'react';
import { CheckMark, Glyph } from '../../components/icons';
import { Button, LoadError, Loader, Modal, Panel } from '../../components/ui';
import { useAsync } from '../../hooks/useAsync';
import { rawApi as api } from '../../lib/api';
import { ERROR_TEXT } from '../../lib/errors';
import { dateTime, money, num, plural } from '../../lib/format';
import { TIER_TONE, tierLabel } from '../../lib/tiers';
import type { PoolTier, SettlementPreview, SettleSummary, TournamentBundle } from '../../lib/types';
import { t as tt, tr } from '../../i18n';
import { localBlockers } from './logic';
import { Note, useRun } from './shared';

const winnersOf = (tiers: PoolTier[]) => tiers.reduce((n, t) => n + t.winners, 0);

/** Предпросмотр, список препятствий и сам расчёт. Предпросмотр обновляется после каждой правки результатов */
export function Settlement({ b, reload }: { b: TournamentBundle; reload: () => Promise<unknown> }) {
  const t = b.tournament;
  const settled = !!t.settled_at;
  const { busy, run } = useRun(reload);
  const p = useAsync(() => api.admin.previewSettlement(t.id), [t.id], [b]);
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  /** пока окно было открыто, суммы сменились: подтвердить надо уже новые */
  const [moved, setMoved] = useState(false);
  const [summary, setSummary] = useState<SettleSummary | null>(null);
  const d = p.data;
  const blockers = d?.blockers ?? localBlockers(b);
  const warnings = !settled && !!d?.warnings?.length && (
    <Note tone="warn" className="mt-3">
      <div className="space-y-1">
        {d.warnings.map((x) => (
          <div key={x.code + x.detail}>
            {x.detail && `${x.detail}: `}
            {ERROR_TEXT[x.code] ?? x.code}
          </div>
        ))}
      </div>
    </Note>
  );

  const settle = async () => {
    let done = false;
    const ok = await run('settle', async () => {
      // отменить нельзя, поэтому платим ровно то, что стоит в окне: результаты могли поправить в другой вкладке
      const now = await api.admin.previewSettlement(t.id);
      if (!now.settled && (now.blockers?.length || now.vip_entrants !== d?.vip_entrants || JSON.stringify(now.distribution) !== JSON.stringify(d?.distribution))) {
        p.setData(now);
        setTyped('');
        setMoved(true);
        return;
      }
      const s = await api.admin.settleTournament(t.id);
      setSummary(s);
      done = true;
      return s.already_settled ? tt('Турнир уже был рассчитан') : tt('Расчёт выполнен, призы начислены');
    });
    if (ok && done) setOpen(false);
  };

  return (
    <>
      <Panel className="p-4">
        <div className="label mb-3 text-gold">{settled ? tt('Итог по тирам ошибок') : tt('Предпросмотр по тирам ошибок')}</div>
        {p.error ? <LoadError error={p.error} retry={p.reload} title={tt('Предпросмотр не посчитан')} /> : !d ? <Loader /> : <Preview d={d} settled={settled} />}
      </Panel>

      <Panel corners className="p-4">
        <div className="flex flex-wrap items-start gap-4">
          <div className="min-w-0 flex-1 basis-72">
            <div className="label mb-2 text-gold">{tt('Расчёт результатов и начисление призов')}</div>
            {settled ? (
              <p className="text-sm text-fog">{tt('Турнир рассчитан {v}. Призы начислены, результаты больше не меняются.', { v: dateTime(t.settled_at) })}</p>
            ) : blockers.length ? (
              <>
                <p className="mb-2 text-sm text-fog">{tt('Пока рассчитать нельзя. Что осталось:')}</p>
                <ul className="space-y-1.5 text-sm text-amber-100">
                  {blockers.map((x) => (
                    <li key={x.code + x.detail} className="flex items-start gap-2">
                      <Glyph name="warn" className="mt-0.5 h-4 w-4 shrink-0 text-gold" />
                      <span className="min-w-0">
                        {ERROR_TEXT[x.code] ?? x.code}
                        {x.detail && `: ${x.detail}`}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="flex items-center gap-2 text-sm text-emerald">
                <CheckMark ok /> {tt('Все итоги внесены и сходятся с матчами: можно рассчитывать.')}
              </p>
            )}
            {warnings}
            {!settled && <p className="mt-3 text-xs leading-relaxed text-mute">{tt('Расчёт выполняется один раз и целиком: ошибки в сетках, щиты, призы по тирам, очки сезона, перенос. Отменить его нельзя. Если нажать дважды, призы второй раз не начислятся.')}</p>}
          </div>
          <Button
            size="lg"
            className="w-full sm:w-auto"
            disabled={settled || !d || !!p.error || p.loading || blockers.length > 0}
            onClick={() => {
              setTyped('');
              setMoved(false);
              setOpen(true);
            }}
          >
            {settled ? tt('Рассчитан') : tt('Запустить расчёт')}
          </Button>
        </div>
        {summary && !summary.already_settled && <Summary s={summary} />}
      </Panel>

      <Modal open={open} onClose={() => setOpen(false)} title={tt('Подтвердите расчёт турнира')}>
        {moved && (
          <Note tone="warn" className="mb-3">
            {blockers.length ? tt('Результаты изменились, рассчитать пока нельзя. Закройте окно: что осталось, написано рядом с кнопкой расчёта.') : tt('Результаты изменились: проверьте новые суммы и подтвердите ещё раз.')}
          </Note>
        )}
        {d && (
          <div className="mb-3 grid grid-cols-2 gap-px overflow-hidden rounded border border-line bg-line text-sm">
            {(
              [
                [tt('Будет начислено'), money(d.distribution.paid_cents)],
                [tt('Получат приз'), String(winnersOf(d.distribution.tiers))],
                [tt('Играют за приз'), String(d.vip_entrants)],
                [tt('Перенос дальше'), money(d.distribution.carryover_out_cents)],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="bg-carbon px-3 py-2">
                <div className="text-xs text-mute">{k}</div>
                <div className="num font-bold text-white">{v}</div>
              </div>
            ))}
          </div>
        )}
        <p className="text-sm leading-relaxed text-fog">
          {tr('После расчёта результаты турнира блокируются, а призы зачисляются на балансы участников. Введите slug турнира {v} для подтверждения.', { v: <code className="rounded bg-ink px-1.5 py-0.5 font-mono text-gold">{t.slug}</code> })}
        </p>
        {warnings}
        <input className="field mt-4 font-mono" value={typed} onChange={(e) => setTyped(e.target.value)} aria-label={tt('Адрес турнира для подтверждения')} autoFocus autoComplete="off" />
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setOpen(false)}>
            {tt('Отмена')}
          </Button>
          <Button loading={!!busy} disabled={typed.trim() !== t.slug || blockers.length > 0} onClick={() => void settle()}>
            {tt('Рассчитать и начислить')}
          </Button>
        </div>
      </Modal>
    </>
  );
}

function Preview({ d, settled }: { d: SettlementPreview; settled: boolean }) {
  // перенос выключен → невыигранное уходит в сезонный фонд; старая база этого поля не присылает
  const carry = d.carryover_enabled !== false;
  const moved = (t: PoolTier) =>
    t.winners
      ? ''
      : t.moved_to === 'carryover'
        ? carry
          ? tt('→ перенос {moved_cents}', { moved_cents: money(t.moved_cents) })
          : tt('→ в сезонный фонд {moved_cents}', { moved_cents: money(t.moved_cents) })
        : tt('→ каскад в {v}', { v: tierLabel(t.errors + 1) });
  const partial = d.five_error_partial ? tt('ещё {n} без бонуса: прогноз заполнен не весь', { n: d.five_error_partial }) : '';
  const people = (n: number) => `${num(n)} ${plural(n, [tt('игрок'), tt('игрока'), tt('игроков')])}`;
  return (
    <div className="space-y-2">
      {!d.results_complete && !settled && <Note tone="warn">{tt('Итоги внесены не полностью — цифры предварительные.')}</Note>}
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-mute">
        <span>{settled ? tr('Играли за приз: {v}', { v: <b className="num text-fog">{num(d.vip_entrants)}</b> }) : tr('Играют за приз: {v}', { v: <b className="num text-fog">{num(d.vip_entrants)}</b> })}</span>
        <span>{tr('Без подписки к первому дедлайну: {v}', { v: <b className="num text-fog">{num(d.non_club)}</b> })}</span>
        <span>{tr('Пул (RTP): {v}', { v: <b className="num text-fog">{money(d.tier_pool_cents)}</b> })}</span>
        <span>{tr('Перенос в тир 0: {v}', { v: <b className="num text-gold">{money(d.carryover_in_cents)}</b> })}</span>
        <span>{settled ? tr('Щитов сработало: {v}', { v: <b className="num text-sky">{num(d.shields)}</b> }) : tr('Щитов сработает: {v}', { v: <b className="num text-sky">{num(d.shields)}</b> })}</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm sm:min-w-[560px]">
          <thead>
            <tr className="border-b border-line text-left">
              <th className="label py-2 font-normal">{tt('Тир')}</th>
              <th className="label hidden py-2 text-right font-normal sm:table-cell">{tt('Доля')}</th>
              <th className="label py-2 text-right font-normal">{tt('Сумма тира')}</th>
              <th className="label py-2 pl-2 text-right font-normal">{tt('Человек')}</th>
              <th className="label py-2 text-right font-normal">{tt('Каждому')}</th>
              <th className="label hidden py-2 pl-3 font-normal sm:table-cell">{tt('Если пусто')}</th>
            </tr>
          </thead>
          <tbody>
            {d.distribution.tiers.map((t) => (
              <tr key={t.errors} className="border-b border-line/50">
                <td className="py-1.5 font-semibold" style={{ color: TIER_TONE[t.errors] }}>
                  {tierLabel(t.errors)}
                  <div className="text-xs font-normal text-mute sm:hidden">
                    {num(t.pct, Number.isInteger(t.pct) ? 0 : 2)}% {moved(t)}
                  </div>
                </td>
                <td className="num hidden py-1.5 text-right text-fog sm:table-cell">{num(t.pct, Number.isInteger(t.pct) ? 0 : 2)}%</td>
                <td className="num py-1.5 text-right text-white">
                  {money(t.total_cents)}
                  {t.incoming_cents > 0 && <span className="ml-1 text-[11px] text-mute">(+{money(t.incoming_cents)})</span>}
                </td>
                <td className="num py-1.5 text-right text-fog">{num(t.winners)}</td>
                <td className="num py-1.5 text-right font-bold text-emerald">{t.winners ? money(t.share_cents) : '—'}</td>
                <td className="hidden py-1.5 pl-3 text-xs text-mute sm:table-cell">{moved(t)}</td>
              </tr>
            ))}
            <tr>
              <td className="py-1.5 font-semibold text-mute">
                {tierLabel(5)}
                {partial && <div className="text-xs font-normal sm:hidden">{partial}</div>}
              </td>
              <td className="num hidden py-1.5 text-right text-mute sm:table-cell">0%</td>
              <td />
              <td className="num py-1.5 text-right text-fog">{num(d.five_error_count)}</td>
              <td className="py-1.5 pl-2 text-right text-sky">{tr('+{five_error_bonus_points} очк. × выслуга', { five_error_bonus_points: num(d.five_error_bonus_points) })}</td>
              <td className="hidden py-1.5 pl-3 text-xs text-mute sm:table-cell">{partial}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div className="grid gap-px overflow-hidden rounded border border-line bg-line text-xs sm:grid-cols-3">
        {(
          [
            [settled ? tt('Выплачено') : tt('Выплатится'), money(d.distribution.paid_cents), 'text-emerald'],
            [tt('Перенос в следующий турнир'), money(d.distribution.carryover_out_cents), 'text-gold'],
            [tt('В сезонный фонд (остаток)'), money(d.distribution.remainder_cents), 'text-sky'],
          ] as const
        ).map(([k, v, c]) => (
          <div key={k} className="bg-carbon px-3 py-2">
            <div className="text-mute">{k}</div>
            <div className={clsx('num font-bold', c)}>{v}</div>
          </div>
        ))}
      </div>
      <p className="text-xs text-mute">{tt('Больше 5 ошибок: {players}. Им приза и бонуса нет.', { players: people(d.beyond_five) })}</p>
    </div>
  );
}

/** Что получилось: показывается сразу после расчёта */
function Summary({ s }: { s: SettleSummary }) {
  const tiers = s.distribution?.tiers ?? [];
  const rows: [string, string][] = [
    [tt('Играли за приз'), num(Number(s.vip_entrants ?? s.club_entries ?? 0))],
    [tt('Пул с переносом'), money(s.pool_cents)],
    [tt('Выплачено'), money(s.distribution?.paid_cents ?? Number(s.paid_cents ?? 0))],
    [tt('Перенос дальше'), money(s.distribution?.carryover_out_cents ?? Number(s.carryover_out_cents ?? 0))],
    ...tiers.map((t): [string, string] => [tt('{v}: победителей', { v: tierLabel(t.errors) }), t.winners ? tt('{winners} · по {share_cents}', { winners: num(t.winners), share_cents: money(t.share_cents) }) : '0']),
    [tt('В сезонный фонд'), money(s.rollover_cents)],
    [tt('Щитов применено'), num(s.shields_used)],
  ];
  return (
    <div className="mt-4 grid grid-cols-2 gap-3 rounded-md border border-emerald/30 bg-emerald/5 p-4 lg:grid-cols-4">
      {rows.map(([k, v]) => (
        <div key={k}>
          <div className="label">{k}</div>
          <div className="num font-bold text-white">{v}</div>
        </div>
      ))}
    </div>
  );
}
