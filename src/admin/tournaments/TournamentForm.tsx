import clsx from 'clsx';
import { useState } from 'react';
import { Button, DateTimeField, Field, formOk, NumberField, Toggle } from '../../components/ui';
import { useAsync } from '../../hooks/useAsync';
import { rawApi as api } from '../../lib/api';
import { FORMAT_LABEL } from '../../lib/constants';
import { ApiError, ERROR_TEXT } from '../../lib/errors';
import { ask, money, num, plural } from '../../lib/format';
import { DEFAULT_TIER_PCTS, tierLabel } from '../../lib/tiers';
import type { Season, Stage, Tournament, TournamentFormat, TournamentStatus } from '../../lib/types';
import { t as tt, tr } from '../../i18n';
import { changes, moved, rulesLocked, slugify, slugOk } from './logic';
import { ClashNote, Note, useEdit, useRun } from './shared';

const DAY = 86_400_000;
const blank = (): Partial<Tournament> => ({
  name: '',
  slug: '',
  status: 'draft',
  starts_at: new Date(Date.now() + 7 * DAY).toISOString(),
  ends_at: new Date(Date.now() + 18 * DAY).toISOString(),
  base_prize_cents: 0,
  vip_entry_contribution_cents: 400,
  rtp_bps: 9000,
  carryover_enabled: true,
  carryover_in_cents: 0,
  tier_pcts: [...DEFAULT_TIER_PCTS],
  five_error_bonus_points: 250,
  is_vip: false,
  location: null,
  logo_url: null,
  format: 'major',
  playoff_size: 8,
});
const pct = (v: number) => num(v, Number.isInteger(v) ? 0 : 2);
/** Призовые правила: закрываются вместе с первым этапом */
const RULES: (keyof Tournament)[] = ['vip_entry_contribution_cents', 'rtp_bps', 'five_error_bonus_points', 'tier_pcts', 'carryover_enabled', 'is_vip'];
const current = async (id: string) => (await api.listTournaments()).find((x) => x.id === id);

/** Перенос. Ответ мог потеряться по дороге: если в базе уже нужная сумма, всё сделано */
async function putJackpot(t: Tournament, to: number) {
  try {
    await api.admin.setJackpot(t.id, t.carryover_in_cents, to);
  } catch (e) {
    if ((await current(t.id))?.carryover_in_cents !== to) throw e;
  }
}

export function TournamentForm({
  t,
  stages = [],
  seasons,
  onSaved,
  onDeleted,
}: {
  t?: Tournament;
  stages?: Stage[];
  seasons: Season[];
  onSaved: (t: Tournament) => void | Promise<void>;
  onDeleted?: () => void | Promise<void>;
}) {
  const { busy, run } = useRun();
  const [fresh] = useState(blank);
  const [rev, setRev] = useState(0);
  // t в refreshOn: после сохранения и расчёта цифры пула другие
  const pool = useAsync(() => (t ? api.getPool(t.id) : Promise.resolve(null)), [t?.id], [t]);

  const settled = !!t?.settled_at;
  const locked = settled || rulesLocked(stages);
  // забытый или уже рассчитанный сезон можно указать и после дедлайна: иначе турнир не рассчитать
  const seasonLocked = settled || (locked && !!t?.season_id && seasons.find((s) => s.id === t.season_id)?.status !== 'settled');

  const base: Partial<Tournament> = t ?? { ...fresh, season_id: seasons.find((s) => s.status === 'active')?.id ?? null };
  const { v: edit, clash, set, reset, sent, done } = useEdit(`tournament:${t?.id ?? 'new'}`, base, {
    drop: ['status'],
    locked: [...(locked ? RULES : []), ...(seasonLocked ? (['season_id'] as const) : []), ...(settled ? (['status', 'starts_at', 'ends_at', 'carryover_in_cents'] as const) : [])],
  });
  const f = { ...base, ...edit };
  const slug = t && edit.slug === undefined ? t.slug : slugify(f.slug || f.name || '');
  const diff = changes(base, 'slug' in edit ? { ...edit, slug } : edit);
  const dirty = Object.keys(t ? diff : edit).length > 0;
  const jackpot = t ? diff.carryover_in_cents : undefined;

  const reason = settled ? tt('Турнир рассчитан: деньги, даты, сезон и формат больше не меняются.') : locked ? `${ERROR_TEXT.RULES_LOCKED}. ${tt('Кроме переноса: его сумму можно поправить до расчёта.')}` : null;
  const sizes = t ? [4, 8, 16] : f.format === 'major' ? [8] : [4, 8, 16];

  const pcts = f.tier_pcts ?? DEFAULT_TIER_PCTS;
  const seasonPct = Math.round((100 - pcts.reduce((a, b) => a + b, 0)) * 100) / 100;
  const badSlug = !!f.name && !slugOk(slug);
  const lateEnd = !!f.starts_at && !!f.ends_at && Date.parse(f.ends_at) < Date.parse(f.starts_at);

  /** Деньги и необратимое — одним вопросом на нажатие */
  const question = () =>
    [
      t &&
        jackpot !== undefined &&
        [
          tt('Изменить перенос с {from} на {to}?', { from: money(t.carryover_in_cents), to: money(jackpot) }),
          f.status !== 'draft' && tt('Игроки увидят новую сумму сразу.'),
          jackpot < t.carryover_in_cents && tt('Разница {sum} в банк переноса не вернётся.', { sum: money(t.carryover_in_cents - jackpot) }),
        ]
          .filter(Boolean)
          .join(' '),
      locked && diff.season_id && tt('Указать сезон «{name}»? Приём уже закрывался, поэтому потом сезон не сменить, пока закрытые этапы не вернутся в UPCOMING.', { name: seasons.find((s) => s.id === diff.season_id)?.name ?? '?' }),
    ]
      .filter(Boolean)
      .join('\n\n');

  const save = () =>
    run('save', async () => {
      const q = question();
      if (q && !ask(q)) return;
      const patch: Partial<Tournament> = t ? { id: t.id, ...diff } : { ...f, slug };
      // совместимость старых колонок с лестницей тиров
      if (patch.tier_pcts) Object.assign(patch, { grand_pool_pct: patch.tier_pcts[0], master_pool_pct: patch.tier_pcts[1] });
      let saved: Tournament;
      if (t) {
        const { carryover_in_cents: _, ...rest } = patch;
        void _;
        try {
          // доли уходят одним списком: с вкладки, открытой раньше, вернулись бы прежние доли соседних тиров
          if (patch.tier_pcts) {
            const now = await current(t.id);
            if (now && moved(t, now, ['tier_pcts'])) throw new ApiError('DATA_CHANGED');
          }
          sent(); // до записи: если перенос не пройдёт, уже сохранённое не должно выглядеть чужой правкой
          // перенос — последним: повторить остальное безвредно, а он сверяется с суммой, которую видел админ
          saved = Object.keys(rest).length > 1 ? await api.admin.saveTournament(rest) : t;
          if (jackpot !== undefined) await putJackpot(t, jackpot);
        } catch (e) {
          // что из отправленного записалось, знает только база. Ищем по id: адрес тоже мог смениться. Введённое остаётся в форме
          await current(t.id).then((now) => (now ? onSaved(now) : onDeleted?.())).catch(() => {});
          throw e;
        }
      } else {
        saved = await api.admin.saveTournament(patch);
        sent();
      }
      await onSaved(saved);
      done();
      return t ? tt('Турнир сохранён') : tt('Турнир создан: этапы и сетка плей-офф добавлены автоматически');
    });

  const remove = (t: Tournament) =>
    run('delete', async () => {
      const sure = (entries: number) =>
        ask(
          [
            tt('Удалить турнир «{name}» вместе с этапами, матчами и вопросами?', { name: t.name }),
            entries > 0 && tt('Пропадут прогнозы: {n} {players}.', { n: entries, players: plural(entries, [tt('игрок'), tt('игрока'), tt('игроков')]) }),
            t.carryover_in_cents > 0 && tt('Перенос {sum} вернётся в банк и достанется следующему новому турниру.', { sum: money(t.carryover_in_cents) }),
            tt('Отменить удаление нельзя.'),
          ]
            .filter(Boolean)
            .join('\n\n'),
        );
      // число прогнозов узнаём заранее: пустой турнир сервер удаляет сразу, без вопроса
      const { entries } = await api.getPool(t.id);
      if (!sure(entries)) return;
      let r = await api.admin.deleteTournament(t.id, entries > 0);
      if (r.needs_confirm) {
        if (!sure(r.entries)) return;
        r = await api.admin.deleteTournament(t.id, true);
      }
      await onDeleted?.();
      return r.returned_cents ? tt('Турнир удалён, {sum} вернулись в банк', { sum: money(r.returned_cents) }) : tt('Турнир удалён');
    });

  return (
    <div key={rev} className="space-y-3" data-form>
      {!t && <div className="label text-gold">{tt('Новый турнир')}</div>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Field label={tt('Название')}>
          <input className="field" value={f.name ?? ''} maxLength={80} onChange={(e) => set({ name: e.target.value })} />
        </Field>
        <div>
          <Field label={tt('Адрес страницы')} hint={badSlug ? undefined : `/tournaments/${slug || '…'}`}>
            <input
              className={clsx('field font-mono', badSlug && 'border-ruby/70')}
              value={f.slug ?? ''}
              maxLength={48}
              aria-invalid={badSlug}
              onChange={(e) => set({ slug: e.target.value })}
              placeholder={tt('из названия')}
            />
          </Field>
          {badSlug && <div className="mt-1 text-xs text-red-300">{tt('Адрес турнира: 3–48 символов, латинские буквы, цифры и дефис')}</div>}
          {t && slug !== t.slug && !badSlug && <div className="mt-1 text-xs text-amber-200">{tt('Старые ссылки на турнир перестанут открываться')}</div>}
        </div>
        <Field label={tt('Логотип (URL)')}>
          <input className="field" value={f.logo_url ?? ''} onChange={(e) => set({ logo_url: e.target.value.trim() || null })} />
        </Field>
        <Field label={tt('Локация / формат')}>
          <input className="field" value={f.location ?? ''} onChange={(e) => set({ location: e.target.value || null })} />
        </Field>
        <Field label={tt('Сезон')} hint={f.season_id || settled ? undefined : tt('Без сезона турнир не рассчитать')}>
          <select className="field" value={f.season_id ?? ''} disabled={seasonLocked} onChange={(e) => set({ season_id: e.target.value || null })}>
            <option value="">{tt('— без сезона —')}</option>
            {seasons.map((s) => (
              <option key={s.id} value={s.id} disabled={s.status === 'settled'}>
                {s.name}
                {{ draft: tt(' · черновик'), active: tt(' · идёт'), finished: tt(' · завершён'), settled: tt(' · рассчитан') }[s.status]}
              </option>
            ))}
          </select>
        </Field>
        <Field label={tt('Формат сетки')} hint={t ? tt('Задаётся при создании') : tt('Этапы и сетка создадутся автоматически')}>
          <select
            className="field"
            value={f.format}
            disabled={!!t}
            onChange={(e) => {
              const format = e.target.value as TournamentFormat;
              set(format === 'major' ? { format, playoff_size: 8 } : { format });
            }}
          >
            {(Object.keys(FORMAT_LABEL) as TournamentFormat[]).map((k) => (
              <option key={k} value={k}>
                {FORMAT_LABEL[k]}
              </option>
            ))}
          </select>
        </Field>
        <Field label={tt('Плей-офф, команд')} hint={!t && f.format === 'major' ? tt('На мейджоре из последней швейцарки выходят 8 команд') : undefined}>
          <select className="field" value={f.playoff_size} disabled={!!t} onChange={(e) => set({ playoff_size: Number(e.target.value) as 4 | 8 | 16 })}>
            {sizes.includes(4) && <option value={4}>{tt('4 (полуфиналы)')}</option>}
            <option value={8}>{tt('8 (с четвертьфиналов)')}</option>
            {sizes.includes(16) && <option value={16}>{tt('16 (с 1/8 финала)')}</option>}
          </select>
        </Field>
        <Field label={tt('Статус')}>
          <select className="field" value={f.status} disabled={settled} onChange={(e) => set({ status: e.target.value as TournamentStatus })}>
            <option value="draft">{tt('Черновик (скрыт)')}</option>
            <option value="upcoming">{tt('Скоро старт')}</option>
            <option value="live">{tt('Идёт')}</option>
            <option value="finished">{tt('Завершён')}</option>
          </select>
        </Field>
        <Field
          label={tt('Старт')}
          hint={t ? tt('Дедлайны этапов меняются во вкладке «Этапы»') : f.format === 'single_elim' ? tt('Это и дедлайн прогнозов') : tt('Дедлайны этапов: старт, затем через каждые 3 дня')}
        >
          <DateTimeField className="field" value={f.starts_at} disabled={settled} onChange={(starts_at) => set({ starts_at })} />
        </Field>
        <div>
          <Field label={tt('Окончание')}>
            <DateTimeField className="field" value={f.ends_at} disabled={settled} onChange={(ends_at) => set({ ends_at })} />
          </Field>
          {lateEnd && <div className="mt-1 text-xs text-red-300">{tt('Окончание не может быть раньше старта')}</div>}
        </div>
        {t?.third_place != null && (
          <Field label={tt('Матч за 3-е место')} hint={tt('виден в турнирной таблице, на призы не влияет')}>
            <select className="field" value={f.third_place ? '1' : '0'} onChange={(e) => set({ third_place: e.target.value === '1' })}>
              <option value="0">{tt('Нет')}</option>
              <option value="1">{tt('Есть')}</option>
            </select>
          </Field>
        )}
      </div>
      {locked && !settled && !t?.season_id && (
        <Note tone="warn">{tt('У турнира нет сезона, а без него расчёт не пройдёт. Выберите сезон и сохраните.')}</Note>
      )}

      <div className="rounded-md border border-line bg-ink/60 p-4">
        <div className="label mb-3 text-gold">{tt('Призовой пул турнира')}</div>
        {reason && <Note className="mb-3">{reason}</Note>}
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          <Field label={tt('Вклад VIP-участника, USD')} hint={tt('за каждого участника с подпиской')}>
            <NumberField scale={100} value={f.vip_entry_contribution_cents} disabled={locked} max={10_000} onChange={(vip_entry_contribution_cents) => set({ vip_entry_contribution_cents })} />
          </Field>
          <Field label="RTP, %" hint={tt('возврат игрокам')}>
            <NumberField scale={100} max={100} value={f.rtp_bps} disabled={locked} onChange={(rtp_bps) => set({ rtp_bps })} />
          </Field>
          <Field
            label={tt('Перенос (carryover), USD')}
            hint={t && jackpot !== undefined ? tt('сейчас {sum}', { sum: money(t.carryover_in_cents) }) : t && !settled ? tt('пополняется расчётом прошлых турниров, ручная правка действует сразу') : tt('меняется расчётом прошлых турниров')}
          >
            <NumberField scale={100} max={1_000_000} value={f.carryover_in_cents} disabled={settled} onChange={(carryover_in_cents) => set({ carryover_in_cents })} />
          </Field>
          <Field label={tt('Бонус за 5 ошибок, очков')} hint={tt('× множитель выслуги, без денег')}>
            <NumberField max={10_000} value={f.five_error_bonus_points ?? 250} disabled={locked} onChange={(five_error_bonus_points) => set({ five_error_bonus_points })} />
          </Field>
          <Field label={tt('Исходящий перенос, USD')} hint={tt('записывается расчётом')}>
            <input className="field" disabled value={money(f.carryover_out_cents ?? 0)} />
          </Field>
        </div>
        <div className="mt-3">
          <div className="label mb-1.5">{tt('Доли тиров ошибок, % от пула (RTP)')}</div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {[0, 1, 2, 3, 4].map((i) => (
              <Field key={i} label={tierLabel(i)} hint={i === 0 ? tt('+ весь перенос') : i === 4 ? (f.carryover_enabled ? tt('пусто → перенос') : tt('пусто → в сезонный фонд')) : tt('пусто → каскад ниже')}>
                <NumberField digits={2} max={100} value={pcts[i] ?? 0} disabled={locked} onChange={(v) => set({ tier_pcts: [0, 1, 2, 3, 4].map((k) => (k === i ? v : (pcts[k] ?? 0))) })} />
              </Field>
            ))}
          </div>
        </div>
        {pool.data && (
          <div className="mt-3 grid grid-cols-2 gap-px overflow-hidden rounded border border-line bg-line text-xs sm:grid-cols-4">
            {(
              [
                [tt('VIP-участников'), num(pool.data.vip_entrants), 'text-fog'],
                [tt('Контур (N × вклад)'), money(pool.data.gross_cents), 'text-fog'],
                [tt('К раздаче: RTP {n}% + перенос', { n: pct(pool.data.rtp_bps / 100) }), money(pool.data.total_cents), 'text-white'],
                [tt('Джекпот 0 ошибок'), money(pool.data.jackpot_cents), 'text-gold'],
              ] as const
            ).map(([k, v, c]) => (
              <div key={k} className="bg-carbon px-3 py-2">
                <div className="text-mute">{k}</div>
                <div className={clsx('num mt-0.5 font-bold', c)}>{v}</div>
              </div>
            ))}
          </div>
        )}
        <div className={clsx('mt-2 text-xs', seasonPct < 0 ? 'text-red-300' : 'text-mute')}>
          {seasonPct < 0
            ? tt('Сумма долей не может быть больше 100%')
            : tr('Σ долей {num}% · остаток в сезонный фонд: <0>{seasonPct}%</0>. Пул = floor(VIP × вклад × RTP); перенос целиком идёт в тир 0 ошибок. Расчёт и начисление — во вкладке «Результаты и расчёт».', { num: pct(100 - seasonPct), seasonPct: pct(seasonPct) }, [<b />])}
        </div>
        <fieldset disabled={locked} className="mt-3 min-w-0 space-y-2 disabled:opacity-55">
          <Toggle checked={f.carryover_enabled ?? true} onChange={(carryover_enabled) => set({ carryover_enabled })} label={tt('Невыигранные доли переносить в следующий турнир (иначе — в сезонный фонд)')} />
          <Toggle checked={!!f.is_vip} onChange={(is_vip) => set({ is_vip })} label={tt('Закрытый VIP-турнир (только Major Legend, повышенный множитель очков)')} />
        </fieldset>
      </div>

      {!!t && dirty && clash && <ClashNote />}
      <div className="sticky bottom-[calc(54px+env(safe-area-inset-bottom))] z-10 -mx-4 -mb-4 flex flex-wrap items-center justify-between gap-2 border-t border-line bg-carbon px-4 py-3 lg:bottom-0">
        {t && onDeleted ? (
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <Button variant="danger" size="sm" disabled={settled || !!busy} loading={busy === 'delete'} onClick={() => remove(t)}>
              {tt('Удалить турнир')}
            </Button>
            {settled && <span className="text-xs text-mute">{tt('Рассчитанный турнир не удаляется: по нему начислены призы')}</span>}
          </div>
        ) : (
          <span />
        )}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {dirty && (
            <Button
              size="sm"
              variant="ghost"
              disabled={!!busy}
              onClick={() => {
                reset();
                setRev(rev + 1); // поле с опечаткой держит свой текст: рисуем форму заново
              }}
            >
              {tt('Отменить правки')}
            </Button>
          )}
          <Button
            loading={busy === 'save'}
            disabled={!!busy || !f.name?.trim() || seasonPct < 0 || lateEnd || (!!t && !dirty)}
            onClick={(e) => formOk(e.currentTarget) && void save()}
          >
            {t ? tt('Сохранить') : tt('Создать турнир')}
          </Button>
        </div>
      </div>
    </div>
  );
}
