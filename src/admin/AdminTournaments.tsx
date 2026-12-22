import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { DEFAULT_TIER_PCTS, tierLabel, TIER_TONE } from '../lib/tiers';
import { PHASE_META, stagePhase } from '../lib/stage-phase';
import { Badge, Button, Empty, Field, Loader, Modal, Panel, SectionTitle, Tabs, Toggle } from '../components/ui';
import { TeamLogo } from '../components/TeamLogo';
import { FORMAT_LABEL, RESULT_LABEL, roundLabel, stageLabel } from '../lib/constants';
import { ask, dateTime, fromLocalInput, money, num, toLocalInput } from '../lib/format';
import { thirdPlaceTeams } from '../features/pickem/EventTable';
import type { ResultBucket, Season, SettleSummary, Stage, StageStatus, SwissMatch, Team, Tournament, TournamentBundle, TournamentFormat, TournamentStatus } from '../lib/types';
import { t as tt, tr } from '../i18n';

type Sub = 'main' | 'stages' | 'bonus' | 'results';

export function AdminTournaments() {
  const list = useAsync(() => api.listTournaments(), []);
  const seasons = useAsync(() => api.listSeasons(), []);
  const teams = useAsync(() => api.listTeams(), []);
  const [slug, setSlug] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [sub, setSub] = useState<Sub>('main');
  const bundle = useAsync(() => (slug ? api.getBundle(slug) : Promise.resolve(null)), [slug]);

  useEffect(() => {
    if (!slug && !creating && list.data?.length) setSlug(list.data[0].slug);
  }, [list.data, slug, creating]);

  const teamMap = useMemo(() => new Map((teams.data ?? []).map((t) => [t.id, t])), [teams.data]);

  if (list.loading && !list.data) return <Loader />;

  return (
    <div className="space-y-3">
      <SectionTitle
        kicker={tt('Конструктор')}
        title={tt('Турниры / Pick\'Em')}
        right={
          <div className="flex items-center gap-2">
          <Link to="/admin/tournaments/teams" className="inline-flex h-10 items-center rounded-sm border border-line px-3 text-xs font-bold uppercase tracking-wider text-fog hover:border-gold/60">{tt('База команд')}</Link>
          <Button
            onClick={() => {
              setCreating(true);
              setSlug(null);
              setSub('main');
            }}
          >{tt('+ Новый турнир')}</Button>
          </div>
        }
      />
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[280px_minmax(0,1fr)]">
        <Panel className="h-fit p-2">
          {(list.data ?? []).map((t) => (
            <button
              key={t.id}
              onClick={() => {
                setCreating(false);
                setSlug(t.slug);
              }}
              className={clsx('flex w-full flex-col items-start rounded-md px-3 py-2.5 text-left transition', slug === t.slug ? 'bg-gold/10 ring-1 ring-gold/50' : 'hover:bg-white/5')}
            >
              <span className="font-bold text-white">{t.name}</span>
              <span className="mt-0.5 flex gap-2 font-mono text-[10px] uppercase tracking-widest text-mute">
                {t.status}
                {t.is_vip && <span className="text-gold">vip</span>}
                {t.settled_at && <span className="text-emerald">settled</span>}
              </span>
            </button>
          ))}
          {!list.data?.length && <div className="p-3 text-sm text-mute">{tt('Турниров пока нет')}</div>}
        </Panel>

        <div className="min-w-0">
          {creating ? (
            <Panel corners className="p-4">
              <TournamentForm
                seasons={seasons.data ?? []}
                onSaved={async (t) => {
                  setCreating(false);
                  await list.reload();
                  setSlug(t.slug);
                  setSub('stages');
                }}
              />
            </Panel>
          ) : !bundle.data ? (
            bundle.loading ? <Loader /> : <Empty title={tt('Выберите турнир')} />
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <h3 className="font-display text-lg leading-none text-white">{bundle.data.tournament.name}</h3>
                {bundle.data.tournament.settled_at && <Badge className="border-emerald/40 bg-emerald/10 text-emerald">{tr('Рассчитан {settled_at}', { settled_at: dateTime(bundle.data.tournament.settled_at) })}</Badge>}
              </div>
              <Tabs<Sub>
                value={sub}
                onChange={setSub}
                items={[
                  { key: 'main', label: tt('Основное') },
                  { key: 'stages', label: tt('Этапы и команды') },
                  { key: 'bonus', label: tt('Бонусные вопросы'), badge: <span className="font-mono text-[10px] text-mute">{bundle.data.questions.length}</span> },
                  { key: 'results', label: tt('Результаты и расчёт') },
                ]}
              />
              {sub === 'main' && (
                <Panel className="p-4">
                  <TournamentForm
                    key={bundle.data.tournament.id}
                    t={bundle.data.tournament}
                    seasons={seasons.data ?? []}
                    onSaved={async (t) => {
                      await list.reload();
                      setSlug(t.slug);
                      await bundle.reload();
                    }}
                    onDeleted={async () => {
                      setSlug(null);
                      await list.reload();
                    }}
                  />
                </Panel>
              )}
              {sub === 'stages' && <StagesEditor b={bundle.data} teams={teams.data ?? []} teamMap={teamMap} reload={bundle.reload} />}
              {sub === 'bonus' && <BonusEditor b={bundle.data} reload={bundle.reload} />}
              {sub === 'results' && <ResultsPanel b={bundle.data} teamMap={teamMap} reload={bundle.reload} />}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// =========================================================================== Основное
function TournamentForm({
  t,
  seasons,
  onSaved,
  onDeleted,
}: {
  t?: Tournament;
  seasons: Season[];
  onSaved: (t: Tournament) => void | Promise<void>;
  onDeleted?: () => void | Promise<void>;
}) {
  const { toast, fail } = useApp();
  const [f, setF] = useState<Partial<Tournament>>(
    t ?? {
      name: '',
      slug: '',
      status: 'draft',
      season_id: seasons.find((s) => s.status === 'active')?.id ?? seasons[0]?.id ?? null,
      starts_at: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      ends_at: new Date(Date.now() + 18 * 86_400_000).toISOString(),
      base_prize_cents: 0,
      vip_entry_contribution_cents: 400,
      rtp_bps: 9000,
      carryover_enabled: true,
      carryover_in_cents: 0,
      grand_pool_pct: 40,
      master_pool_pct: 25,
      tier_pcts: [...DEFAULT_TIER_PCTS],
      five_error_bonus_points: 250,
      is_vip: false,
      location: '',
      logo_url: '',
      format: 'major',
      playoff_size: 8,
    },
  );
  const [busy, setBusy] = useState(false);
  const pool = useAsync(() => (t ? api.getPool(t.id) : Promise.resolve(null)), [t?.id]);
  const set = (p: Partial<Tournament>) => setF((x) => ({ ...x, ...p }));
  const pcts = f.tier_pcts ?? DEFAULT_TIER_PCTS;
  const seasonPct = Math.round((100 - pcts.reduce((a, b) => a + Number(b || 0), 0)) * 100) / 100;
  const setPct = (i: number, v: number) => set({ tier_pcts: pcts.map((x, k) => (k === i ? v : x)) });

  const save = async () => {
    setBusy(true);
    try {
      const saved = await api.admin.saveTournament({
        ...f,
        // совместимость старых колонок с лестницей тиров
        grand_pool_pct: pcts[0],
        master_pool_pct: pcts[1],
        slug: (f.slug || f.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
        logo_url: f.logo_url || null,
        location: f.location || null,
      });
      toast(t ? tt('Турнир сохранён') : tt('Турнир создан: этапы и сетка плей-офф добавлены автоматически'), 'success');
      await onSaved(saved);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      {!t && <div className="label text-gold">{tt('Новый турнир')}</div>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Field label={tt('Название')}>
          <input className="field" value={f.name ?? ''} onChange={(e) => set({ name: e.target.value })} />
        </Field>
        <Field label="Slug (URL)" hint={tt('латиница, цифры, дефис')}>
          <input className="field font-mono" value={f.slug ?? ''} onChange={(e) => set({ slug: e.target.value })} placeholder="winter-clash-2027" />
        </Field>
        <Field label={tt('Логотип (URL)')}>
          <input className="field" value={f.logo_url ?? ''} onChange={(e) => set({ logo_url: e.target.value })} />
        </Field>
        <Field label={tt('Локация / формат')}>
          <input className="field" value={f.location ?? ''} onChange={(e) => set({ location: e.target.value })} />
        </Field>
        <Field label={tt('Сезон')}>
          <select className="field" value={f.season_id ?? ''} onChange={(e) => set({ season_id: e.target.value || null })}>
            <option value="">{tt('— без сезона —')}</option>
            {seasons.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={tt('Формат сетки')} hint={t ? tt('Задаётся при создании') : tt('Этапы и сетка создадутся автоматически')}>
          <select className="field" value={f.format} disabled={!!t} onChange={(e) => set({ format: e.target.value as TournamentFormat })}>
            {(Object.keys(FORMAT_LABEL) as TournamentFormat[]).map((k) => (
              <option key={k} value={k}>
                {FORMAT_LABEL[k]}
              </option>
            ))}
          </select>
        </Field>
        <Field label={tt('Плей-офф, команд')}>
          <select className="field" value={f.playoff_size} disabled={!!t} onChange={(e) => set({ playoff_size: Number(e.target.value) as 4 | 8 | 16 })}>
            <option value={4}>{tt('4 (полуфиналы)')}</option>
            <option value={8}>{tt('8 (с четвертьфиналов)')}</option>
            <option value={16}>{tt('16 (с 1/8 финала)')}</option>
          </select>
        </Field>
        <Field label={tt('Статус')}>
          <select className="field" value={f.status} onChange={(e) => set({ status: e.target.value as TournamentStatus })}>
            <option value="draft">{tt('Черновик (скрыт)')}</option>
            <option value="upcoming">{tt('Скоро старт')}</option>
            <option value="live">{tt('Идёт')}</option>
            <option value="finished">{tt('Завершён')}</option>
          </select>
        </Field>
        <Field label={tt('Старт')} hint={t ? tt('Дедлайны этапов меняются во вкладке «Этапы»') : tt('Дедлайны этапов: старт, +4 и +8 дней')}>
          <input type="datetime-local" className="field" value={toLocalInput(f.starts_at)} onChange={(e) => set({ starts_at: fromLocalInput(e.target.value) })} />
        </Field>
        {t?.third_place != null && (
          <Field label={tt('Матч за 3-е место')} hint={tt('виден в турнирной таблице, на призы не влияет')}>
            <select className="field" value={f.third_place ? '1' : '0'} onChange={(e) => set({ third_place: e.target.value === '1' })}>
              <option value="0">{tt('Нет')}</option>
              <option value="1">{tt('Есть')}</option>
            </select>
          </Field>
        )}
        <Field label={tt('Окончание')}>
          <input type="datetime-local" className="field" value={toLocalInput(f.ends_at)} onChange={(e) => set({ ends_at: fromLocalInput(e.target.value) })} />
        </Field>
      </div>

      <div className="rounded-md border border-line bg-ink/60 p-4">
        <div className="label mb-3 text-gold">{tt('Призовой пул турнира')}</div>
        <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
          <Field label={tt('Вклад VIP-участника, USD')} hint="vip_entry_contribution">
            <input
              className="field"
              inputMode="decimal"
              value={(f.vip_entry_contribution_cents ?? 0) / 100}
              onChange={(e) => set({ vip_entry_contribution_cents: Math.round(Number(e.target.value) * 100) || 0 })}
            />
          </Field>
          <Field label="RTP, %" hint={tt('возврат игрокам')}>
            <input
              className="field"
              inputMode="decimal"
              value={(f.rtp_bps ?? 0) / 100}
              onChange={(e) => set({ rtp_bps: Math.min(10000, Math.max(0, Math.round(Number(e.target.value) * 100) || 0)) })}
            />
          </Field>
          <Field label={tt('Перенос (carryover), USD')} hint={tt('меняется расчётом прошлых турниров')}>
            <input
              className="field"
              inputMode="decimal"
              value={(f.carryover_in_cents ?? 0) / 100}
              onChange={(e) => set({ carryover_in_cents: Math.max(0, Math.round(Number(e.target.value) * 100) || 0) })}
            />
          </Field>
          <Field label={tt('Бонус за 5 ошибок, очков')} hint={tt('× множитель выслуги, без денег')}>
            <input
              className="field"
              inputMode="numeric"
              value={f.five_error_bonus_points ?? 250}
              onChange={(e) => set({ five_error_bonus_points: Math.min(10000, Math.max(0, Math.round(Number(e.target.value)) || 0)) })}
            />
          </Field>
          <Field label={tt('Исходящий перенос, USD')} hint={tt('записывается расчётом')}>
            <input className="field" disabled value={money(f.carryover_out_cents ?? 0)} />
          </Field>
        </div>
        <div className="mt-3">
          <div className="label mb-1.5">{tt('Доли тиров ошибок, % от пула (RTP)')}</div>
          <div className="grid grid-cols-5 gap-2">
            {[0, 1, 2, 3, 4].map(tierLabel).map((l, i) => (
              <Field key={l} label={l} hint={i === 0 ? tt('+ весь перенос') : i === 4 ? tt('пусто → перенос') : tt('пусто → каскад ниже')}>
                <input className="field" inputMode="decimal" value={pcts[i] ?? 0} onChange={(e) => setPct(i, Math.max(0, Number(e.target.value.replace(',', '.')) || 0))} />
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
                [`distributable_pool · RTP ${num(pool.data.rtp_bps / 100)}%`, money(pool.data.total_cents), 'text-white'],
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
        <div className={clsx('mt-2 text-xs', seasonPct < 0 ? 'text-ruby' : 'text-mute')}>{tr('Σ долей {num}% · остаток в сезонный фонд: <0>{seasonPct}%</0>. Пул = floor(VIP × вклад × RTP); перенос целиком идёт в тир 0 ошибок. Расчёт и начисление — во вкладке «Результаты и расчёт».', { num: num(100 - seasonPct), seasonPct: num(seasonPct) }, [<b />])}</div>
        <div className="mt-3">
          <Toggle checked={f.carryover_enabled ?? true} onChange={(v) => set({ carryover_enabled: v })} label={tt('Невыигранные доли переносить в следующий турнир (иначе — в сезонный фонд)')} />
        </div>
        <div className="mt-2">
          <Toggle checked={!!f.is_vip} onChange={(v) => set({ is_vip: v })} label={tt('Закрытый VIP-турнир (только Major Legend, повышенный множитель очков)')} />
        </div>
      </div>

      <div className="sticky bottom-0 z-10 -mx-4 -mb-4 flex flex-wrap justify-between gap-2 border-t border-line bg-carbon px-4 py-3">
        {t && onDeleted ? (
          <Button
            variant="danger"
            size="sm"
            disabled={!!t.settled_at}
            onClick={async () => {
              if (!ask(tt('Удалить турнир «{name}» со всеми этапами и прогнозами?', { name: t.name }))) return;
              try {
                await api.admin.deleteTournament(t.id);
                toast(tt('Турнир удалён'), 'success');
                await onDeleted();
              } catch (e) {
                fail(e);
              }
            }}
          >{tt('Удалить турнир')}</Button>
        ) : (
          <span />
        )}
        <Button loading={busy} disabled={!f.name || seasonPct < 0} onClick={save}>
          {t ? tt('Сохранить') : tt('Создать турнир')}
        </Button>
      </div>
    </div>
  );
}

// =========================================================================== Этапы и команды
function StagesEditor({ b, teams, teamMap, reload }: { b: TournamentBundle; teams: Team[]; teamMap: Map<string, Team>; reload: () => Promise<void> }) {
  return (
    <div className="space-y-3">
      {b.stages.map((s) => (
        <StageCard key={s.id} stage={s} b={b} teams={teams} teamMap={teamMap} reload={reload} />
      ))}
    </div>
  );
}

function StageCard({ stage, b, teams, teamMap, reload }: { stage: Stage; b: TournamentBundle; teams: Team[]; teamMap: Map<string, Team>; reload: () => Promise<void> }) {
  const { toast, fail } = useApp();
  const [meta, setMeta] = useState({
    name: stage.name,
    lock_at: stage.lock_at,
    status: stage.status,
    team_count: stage.team_count,
    slots_30: stage.slots_30,
    slots_adv: stage.slots_adv,
    slots_03: stage.slots_03,
  });
  const cap = meta.team_count;
  const current = useMemo(
    () => b.stageTeams.filter((x) => x.stage_id === stage.id).sort((a, c) => (a.seed ?? 99) - (c.seed ?? 99)).map((x) => x.team_id),
    [b.stageTeams, stage.id],
  );
  const [roster, setRoster] = useState<string[]>(current);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => setRoster(current), [current]);

  const matches = b.matches.filter((m) => m.stage_id === stage.id && m.round === 1).sort((a, c) => a.slot - c.slot);
  const [pairs, setPairs] = useState(() => matches.map((m) => [m.team_a ?? '', m.team_b ?? '']));
  useEffect(() => setPairs(b.matches.filter((m) => m.stage_id === stage.id && m.round === 1).sort((a, c) => a.slot - c.slot).map((m) => [m.team_a ?? '', m.team_b ?? ''])), [b.matches, stage.id]);

  const run = async (key: string, fn: () => Promise<void>, ok: string) => {
    setBusy(key);
    try {
      await fn();
      toast(ok, 'success');
      await reload();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  // команды из предыдущего этапа, прошедшие дальше — для быстрого заполнения
  const prev = b.stages.find((s) => s.ord === stage.ord - 1);
  const advancedFromPrev = prev ? b.swissResults.filter((r) => r.stage_id === prev.id && (r.bucket === '3-0' || r.bucket === 'advance')).map((r) => r.team_id) : [];
  const pool = teams.filter((t) => !roster.includes(t.id) && (!q || `${t.name} ${t.tag}`.toLowerCase().includes(q.toLowerCase())));
  const usedInPairs = pairs.flat().filter(Boolean);

  return (
    <Panel className="p-4">
      <div className="flex flex-wrap items-end gap-3">
        <Badge className="border-gold/40 bg-gold/10 text-gold">{stageLabel(b.stages, stage)}</Badge>
        <Badge className={PHASE_META[stagePhase(stage)].tone}>{PHASE_META[stagePhase(stage)].short}</Badge>
        <Field label={tt('Название')} className="min-w-[220px] flex-1">
          <input className="field" value={meta.name} onChange={(e) => setMeta({ ...meta, name: e.target.value })} />
        </Field>
        <Field label={tt('Lock (дедлайн)')}>
          <input type="datetime-local" className="field" value={toLocalInput(meta.lock_at)} onChange={(e) => setMeta({ ...meta, lock_at: fromLocalInput(e.target.value) })} />
        </Field>
        <Field label={tt('Статус стейджа')}>
          <select className="field" value={meta.status} onChange={(e) => setMeta({ ...meta, status: e.target.value as StageStatus })}>
            <option value="draft">{tt('UPCOMING — ждёт состав')}</option>
            <option value="open">{tt('OPEN — приём до lock')}</option>
            <option value="locked">{tt('LOCKED — заморожен')}</option>
            <option value="settled">{tt('FINISHED — итоги зафиксированы')}</option>
          </select>
        </Field>
        <Button
          variant="outline"
          loading={busy === 'meta'}
          onClick={() =>
            run(
              'meta',
              async () => {
                const { status, lock_at, ...rest } = meta;
                await api.admin.saveStage(stage.id, rest);
                // статус и дедлайн — через серверную проверку (состав, lock в будущем, полнота итогов)
                if (status !== stage.status || lock_at !== stage.lock_at) await api.admin.setStage(stage.id, status, lock_at);
              },
              tt('Этап сохранён'),
            )
          }
        >{tt('Сохранить')}</Button>
      </div>
      {stage.kind === 'swiss' && (
        <div className="mt-3 flex flex-wrap items-end gap-3 rounded border border-line bg-ink/50 p-3">
          <span className="label w-full">{tr('Корзины прогноза · {v}', { v: stage.variant === 'groups' ? tt('групповой этап: «кто пройдёт»') : tt('швейцарка до 3 побед / 3 поражений') })}</span>
          {(
            [
              ['team_count', tt('Команд')],
              ...(stage.variant === 'groups' ? [['slots_adv', tt('Проходят')]] : [['slots_30', tt('Слотов 3:0')], ['slots_adv', tt('Слотов 3:1 / 3:2')], ['slots_03', tt('Слотов 0:3')]]),
            ] as [keyof typeof meta, string][]
          ).map(([k, label]) => (
            <Field key={k} label={label}>
              <input className="field h-10 w-24 py-1" inputMode="numeric" value={meta[k] as number} onChange={(e) => setMeta({ ...meta, [k]: Number(e.target.value) || 0 })} />
            </Field>
          ))}
          <span className="pb-2 text-xs text-mute">{tr('Слотов в прогнозе: {v} · вылет без прогноза: {v2}', { v: <b className="num text-fog">{meta.slots_30 + meta.slots_adv + meta.slots_03}</b>, v2: <b className="num text-fog">{meta.team_count - meta.slots_30 - meta.slots_adv - meta.slots_03}</b> })}</span>
        </div>
      )}

      {stage.kind === 'swiss' ? (
        <div className="mt-5 grid gap-4 xl:grid-cols-2">
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="label">{tt('Состав этапа (порядок = посев)')}</span>
              <span className={clsx('font-mono text-sm font-bold', roster.length === cap ? 'text-emerald' : 'text-gold')}>{roster.length}/{cap}</span>
            </div>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 xl:grid-cols-2 2xl:grid-cols-4">
              {roster.map((id, i) => (
                <button
                  key={id}
                  onClick={() => setRoster(roster.filter((x) => x !== id))}
                  className="group flex items-center gap-2 rounded-lg border border-line bg-ink px-2 py-1.5 text-left text-xs hover:border-ruby/60"
                  title={tt('Убрать из этапа')}
                >
                  <span className="w-4 font-mono text-mute">{i + 1}</span>
                  <TeamLogo team={teamMap.get(id)} size={22} />
                  <span className="truncate font-semibold text-white">{teamMap.get(id)?.tag}</span>
                  <span className="ml-auto text-mute group-hover:text-ruby">×</span>
                </button>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" loading={busy === 'roster'} disabled={roster.length > cap} onClick={() => run('roster', () => api.admin.setStageTeams(stage.id, roster), tt('Состав сохранён'))}>{tt('Сохранить состав')}</Button>
              {advancedFromPrev.length > 0 && (
                <Button size="sm" variant="outline" onClick={() => setRoster([...new Set([...roster, ...advancedFromPrev])].slice(0, cap))}>{tr('+ Прошедшие из Stage {v} ({length})', { v: stage.ord - 1, length: advancedFromPrev.length })}</Button>
              )}
              {roster.length > 0 && (
                <Button size="sm" variant="ghost" onClick={() => setRoster([])}>{tt('Очистить')}</Button>
              )}
            </div>
          </div>
          <div>
            <div className="mb-2 flex items-center gap-2">
              <span className="label">{tt('Справочник — клик добавляет')}</span>
              <input className="field ml-auto h-9 w-44 py-1 text-sm" placeholder={tt('Поиск')} value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <div className="grid max-h-72 grid-cols-2 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-3">
              {pool.map((t) => (
                <button
                  key={t.id}
                  disabled={roster.length >= cap}
                  onClick={() => setRoster([...roster, t.id])}
                  className="flex items-center gap-2 rounded-lg border border-line bg-carbon-2 px-2 py-1.5 text-left text-xs hover:border-gold/60 disabled:opacity-40"
                >
                  <TeamLogo team={t} size={22} />
                  <span className="truncate text-fog">{t.name}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}
      {stage.kind === 'swiss' && <SwissMatchesEditor stage={stage} b={b} teamMap={teamMap} roster={current} reload={reload} />}
      {stage.kind === 'playoffs' && (
        <div className="mt-5">
          <div className="label mb-2">{tr('Пары первого раунда · {roundLabel}', { roundLabel: roundLabel(1, Math.max(...b.matches.filter((m) => m.stage_id === stage.id).map((m) => m.round))) })}</div>
          <div className="grid gap-3 md:grid-cols-2">
            {matches.map((m, i) => (
              <div key={m.id} className="flex items-center gap-2 rounded-md border border-line bg-ink p-2">
                <span className="w-8 font-mono text-xs text-mute">#{m.slot}</span>
                {[0, 1].map((side) => (
                  <select
                    key={side}
                    className="field h-10 py-1 text-sm"
                    value={pairs[i]?.[side] ?? ''}
                    onChange={(e) => setPairs(pairs.map((p, j) => (j === i ? (side === 0 ? [e.target.value, p[1]] : [p[0], e.target.value]) : p)))}
                    aria-label={tt('Пара {slot}, команда {v}', { slot: m.slot, v: side + 1 })}
                  >
                    <option value="">— TBD —</option>
                    {teams.map((t) => (
                      <option key={t.id} value={t.id} disabled={usedInPairs.includes(t.id) && pairs[i]?.[side] !== t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                ))}
              </div>
            ))}
          </div>
          <Button
            size="sm"
            className="mt-3"
            loading={busy === 'pairs'}
            onClick={() =>
              run(
                'pairs',
                async () => {
                  for (let i = 0; i < matches.length; i++) await api.admin.setMatchTeams(matches[i].id, pairs[i][0] || null, pairs[i][1] || null);
                },
                tt('Пары плей-офф сохранены'),
              )
            }
          >{tt('Сохранить пары')}</Button>
        </div>
      )}
      <AdvancePanel stage={stage} b={b} teams={teams} teamMap={teamMap} reload={reload} />
    </Panel>
  );
}

// =========================================================================== Бонусные вопросы
function BonusEditor({ b, reload }: { b: TournamentBundle; reload: () => Promise<void> }) {
  const { toast, fail } = useApp();
  const settled = !!b.tournament.settled_at;
  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    try {
      await fn();
      if (ok) toast(ok, 'success');
      await reload();
    } catch (e) {
      fail(e);
    }
  };
  const firstLock = b.stages[0]?.lock_at ?? b.tournament.starts_at;

  return (
    <div className="space-y-3">
      {b.questions.map((q, i) => (
        <QuestionEditor key={q.id} q={q} index={i} disabled={settled} act={act} />
      ))}
      {!b.questions.length && <Empty title={tt('Вопросов нет')}>{tt('Добавьте 3–5 вопросов: MVP, карта с наибольшим числом раундов, овертаймы в финале…')}</Empty>}
      <Button
        variant="outline"
        disabled={settled}
        onClick={() =>
          act(
            () =>
              api.admin.saveQuestion({
                tournament_id: b.tournament.id,
                prompt: tt('Новый вопрос'),
                points: 3,
                ord: b.questions.length + 1,
                lock_at: firstLock,
              }),
            tt('Вопрос добавлен'),
          )
        }
      >{tt('+ Вопрос')}</Button>
    </div>
  );
}

function QuestionEditor({
  q,
  index,
  disabled,
  act,
}: {
  q: TournamentBundle['questions'][number];
  index: number;
  disabled: boolean;
  act: (fn: () => Promise<unknown>, ok?: string) => Promise<void>;
}) {
  const [f, setF] = useState({ prompt: q.prompt, points: q.points, lock_at: q.lock_at });
  const [opt, setOpt] = useState('');
  const dirty = f.prompt !== q.prompt || f.points !== q.points || f.lock_at !== q.lock_at;
  return (
    <Panel className="p-4">
      <div className="flex flex-wrap items-end gap-3">
        <span className="grid h-10 w-10 place-items-center rounded-lg border border-gold/40 bg-gold/10 font-display text-gold">{index + 1}</span>
        <Field label={tt('Вопрос')} className="min-w-[240px] flex-1">
          <input className="field" value={f.prompt} disabled={disabled} onChange={(e) => setF({ ...f, prompt: e.target.value })} />
        </Field>
        <Field label={tt('Очки')}>
          <input className="field w-20" inputMode="numeric" disabled={disabled} value={f.points} onChange={(e) => setF({ ...f, points: Number(e.target.value) || 0 })} />
        </Field>
        <Field label="Lock">
          <input type="datetime-local" className="field" disabled={disabled} value={toLocalInput(f.lock_at)} onChange={(e) => setF({ ...f, lock_at: fromLocalInput(e.target.value) })} />
        </Field>
        <Button size="sm" variant="outline" disabled={!dirty || disabled} onClick={() => act(() => api.admin.saveQuestion({ id: q.id, ...f }), tt('Вопрос сохранён'))}>{tt('Сохранить')}</Button>
        <Button size="sm" variant="ghost" className="text-ruby" disabled={disabled} onClick={() => ask(tt('Удалить вопрос?')) && act(() => api.admin.deleteQuestion(q.id), tt('Вопрос удалён'))}>{tt('Удалить')}</Button>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {q.options.map((o) => (
          <span key={o.id} className="inline-flex items-center gap-1 rounded-lg border border-line bg-ink py-1 pl-3 pr-1 text-sm text-fog">
            {o.label}
            <button disabled={disabled} className="grid h-6 w-6 place-items-center rounded text-mute hover:bg-white/10 hover:text-ruby" onClick={() => act(() => api.admin.deleteOption(o.id))} aria-label={tt('Удалить вариант {label}', { label: o.label })}>
              ×
            </button>
          </span>
        ))}
        <form
          className="flex gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            if (!opt.trim()) return;
            void act(() => api.admin.saveOption({ question_id: q.id, label: opt.trim(), ord: q.options.length + 1 })).then(() => setOpt(''));
          }}
        >
          <input className="field h-9 w-44 py-1 text-sm" placeholder={tt('Новый вариант')} value={opt} disabled={disabled} onChange={(e) => setOpt(e.target.value)} />
          <Button size="sm" variant="outline" type="submit" disabled={disabled || !opt.trim()}>
            +
          </Button>
        </form>
      </div>
    </Panel>
  );
}

// =========================================================================== Результаты и расчёт
const ALL_RESULT_KEYS: ResultBucket[] = ['3-0', 'advance', '0-3', 'eliminated'];
const resultLimits = (st: Stage): Record<ResultBucket, number> => ({
  '3-0': st.slots_30,
  advance: st.slots_adv,
  '0-3': st.slots_03,
  eliminated: st.team_count - st.slots_30 - st.slots_adv - st.slots_03,
});

function ResultsPanel({ b, teamMap, reload }: { b: TournamentBundle; teamMap: Map<string, Team>; reload: () => Promise<void> }) {
  const { toast, fail } = useApp();
  const [settleOpen, setSettleOpen] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [summary, setSummary] = useState<SettleSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const settled = !!b.tournament.settled_at;

  const swissStages = b.stages.filter((s) => s.kind === 'swiss');
  const playoffStage = b.stages.find((s) => s.kind === 'playoffs');
  const matches = b.matches.filter((m) => m.stage_id === playoffStage?.id);
  const totalRounds = Math.max(0, ...matches.map((m) => m.round));

  const checks = [
    { ok: b.stages.every((s) => Date.now() >= Date.parse(s.lock_at)), label: tt('Все этапы прошли дедлайн (lock)') },
    ...swissStages.map((s) => ({
      ok: b.swissResults.filter((r) => r.stage_id === s.id).length === s.team_count,
      label: tt('{name}: итоги всех {team_count} команд', { name: s.name, team_count: s.team_count }),
    })),
    { ok: matches.length > 0 && matches.every((m) => m.winner), label: tt('Плей-офф: победители всех {length} матчей', { length: matches.length }) },
    { ok: b.questions.every((q) => q.is_void || q.correct_option_id), label: tt('Бонусы: ответы отмечены') },
    { ok: !!b.tournament.season_id, label: tt('Турнир привязан к сезону') },
  ];
  const ready = checks.every((c) => c.ok);

  const settle = async () => {
    setBusy(true);
    try {
      const s = await api.admin.settleTournament(b.tournament.id);
      setSummary(s);
      toast(s.already_settled ? tt('Турнир уже был рассчитан') : tt('Расчёт выполнен, призы начислены'), 'success');
      setSettleOpen(false);
      await reload();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      {swissStages.map((s) => (
        <SwissResultsEditor key={s.id} stage={s} b={b} teamMap={teamMap} reload={reload} disabled={settled} />
      ))}

      {playoffStage && (
        <Panel className="p-4">
          <div className="label mb-3 text-gold">{tr('{name}: победители матчей', { name: playoffStage.name })}</div>
          <div className="grid gap-4" style={{ gridTemplateColumns: `repeat(${totalRounds}, minmax(0, 1fr))` }}>
            {Array.from({ length: totalRounds }, (_, i) => i + 1).map((round) => (
              <div key={round} className="min-w-0 space-y-2">
                <div className="label">{roundLabel(round, totalRounds)}</div>
                {matches
                  .filter((m) => m.round === round)
                  .sort((a, c) => a.slot - c.slot)
                  .map((m) => (
                    <PlayoffResultRow key={m.id} m={m} teamMap={teamMap} disabled={settled} reload={reload} />
                  ))}
              </div>
            ))}
          </div>
          <p className="mt-2 text-xs text-mute">{tt('Победитель автоматически переходит в следующий раунд (серверный триггер); смена исхода сбрасывает зависимые матчи.')}</p>
          {b.tournament.third_place && <ThirdPlaceEditor b={b} matches={matches} teamMap={teamMap} reload={reload} />}
        </Panel>
      )}

      {b.questions.length > 0 && (
        <Panel className="p-4">
          <div className="label mb-3 text-gold">{tt('Ответы на бонусные вопросы')}</div>
          <div className="space-y-3">
            {b.questions.map((q) => (
              <div key={q.id} className="flex flex-wrap items-center gap-2">
                <span className="mr-2 min-w-[200px] font-semibold text-white">{q.prompt}</span>
                {q.options.map((o) => (
                  <button
                    key={o.id}
                    disabled={settled}
                    onClick={async () => {
                      try {
                        await api.admin.setCorrectOption(q.id, q.correct_option_id === o.id ? null : o.id);
                        await reload();
                      } catch (e) {
                        fail(e);
                      }
                    }}
                    className={clsx('rounded-lg border px-2.5 py-1 text-sm', q.correct_option_id === o.id ? 'border-emerald bg-emerald/15 text-emerald' : 'border-line text-fog hover:border-fog/40')}
                  >
                    {o.label}
                  </button>
                ))}
                <button
                  disabled={settled}
                  onClick={async () => {
                    try {
                      await api.admin.setCorrectOption(q.id, null, !q.is_void);
                      await reload();
                    } catch (e) {
                      fail(e);
                    }
                  }}
                  className={clsx('rounded-lg border px-2.5 py-1 text-xs', q.is_void ? 'border-ruby bg-ruby/10 text-red-300' : 'border-line text-mute')}
                >
                  {q.is_void ? tt('Аннулирован') : tt('Аннулировать')}
                </button>
              </div>
            ))}
          </div>
        </Panel>
      )}

      <SettlementPreviewPanel tournamentId={b.tournament.id} settled={settled} />

      {/* ---- Расчёт ---- */}
      <Panel corners className="p-4">
        <div className="flex flex-wrap items-start gap-5">
          <div className="min-w-0 flex-1">
            <div className="label mb-2 text-gold">{tt('Расчёт результатов и начисление призов')}</div>
            <ul className="grid gap-1.5 text-sm sm:grid-cols-2">
              {checks.map((c) => (
                <li key={c.label} className={c.ok ? 'text-emerald' : 'text-mute'}>
                  {c.ok ? '✓' : '○'} {c.label}
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs leading-relaxed text-mute">{tr('Выполняется одной транзакцией в Postgres (<0>settle_tournament</0>, FOR UPDATE): ошибки по сетке, «Щит от 1 ошибки», лестница тиров 0–4 ошибок с каскадом, бонус очков за 5 ошибок, перенос джекпота. Повторный запуск идемпотентен — призы не начисляются дважды.', {}, [<code className="font-mono" />])}</p>
          </div>
          <Button size="lg" disabled={!ready || settled} onClick={() => setSettleOpen(true)}>
            {settled ? tt('Рассчитан') : tt('Запустить расчёт')}
          </Button>
        </div>
        {summary && <SummaryView s={summary} />}
      </Panel>

      <Modal open={settleOpen} onClose={() => setSettleOpen(false)} title={tt('Подтвердите расчёт турнира')}>
        <p className="text-sm leading-relaxed text-fog">{tr('После расчёта результаты турнира блокируются, а призы зачисляются на балансы участников. Введите slug турнира {v} для подтверждения.', { v: <code className="rounded bg-ink px-1.5 py-0.5 font-mono text-gold">{b.tournament.slug}</code> })}</p>
        <input className="field mt-4 font-mono" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} autoFocus />
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setSettleOpen(false)}>{tt('Отмена')}</Button>
          <Button loading={busy} disabled={confirmText !== b.tournament.slug} onClick={settle}>{tt('Рассчитать и начислить')}</Button>
        </div>
      </Modal>
    </div>
  );
}

function SummaryView({ s }: { s: SettleSummary }) {
  const rows: [string, string][] = [
    [tt('VIP-участников'), num(Number(s.vip_entrants ?? s.club_entries ?? 0))],
    ['distributable_pool', money(s.pool_cents ?? 0)],
    [tt('Выплачено'), money(Number(s.paid_cents ?? 0))],
    [tt('Перенос дальше'), money(Number(s.carryover_out_cents ?? 0))],
    ...((s.distribution?.tiers ?? []) as { errors: number; winners: number; share_cents: number }[]).map(
      (t) => [tt('{v}: победителей', { v: tierLabel(t.errors) }), tt('{winners} · по {share_cents}', { winners: t.winners, share_cents: money(t.share_cents) })] as [string, string],
    ),
    [tt('В сезонный фонд'), money(s.rollover_cents ?? 0)],
    [tt('Щитов применено'), num(s.shields_used ?? 0)],
  ];
  return (
    <div className="mt-4 grid gap-2 rounded-md border border-emerald/30 bg-emerald/5 p-4 sm:grid-cols-2 lg:grid-cols-4">
      {rows.map(([k, v]) => (
        <div key={k}>
          <div className="label">{k}</div>
          <div className="font-display text-white">{v}</div>
        </div>
      ))}
    </div>
  );
}

function SwissResultsEditor({ stage, b, teamMap, reload, disabled }: { stage: Stage; b: TournamentBundle; teamMap: Map<string, Team>; reload: () => Promise<void>; disabled: boolean }) {
  const { toast, fail } = useApp();
  const roster = useMemo(() => b.stageTeams.filter((x) => x.stage_id === stage.id).sort((a, c) => (a.seed ?? 99) - (c.seed ?? 99)).map((x) => x.team_id), [b.stageTeams, stage.id]);
  const initial = useMemo(() => Object.fromEntries(b.swissResults.filter((r) => r.stage_id === stage.id).map((r) => [r.team_id, r.bucket])) as Record<string, ResultBucket>, [b.swissResults, stage.id]);
  const [res, setRes] = useState<Record<string, ResultBucket>>(initial);
  const [busy, setBusy] = useState(false);
  useEffect(() => setRes(initial), [initial]);

  const RESULT_LIMIT = resultLimits(stage);
  const RESULT_KEYS = ALL_RESULT_KEYS.filter((k) => RESULT_LIMIT[k] > 0);
  const counts = RESULT_KEYS.map((k) => Object.values(res).filter((v) => v === k).length);
  const complete = RESULT_KEYS.every((k, i) => counts[i] === RESULT_LIMIT[k]);

  return (
    <Panel className="p-4">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <div className="label text-gold">{tr('{name}: фактические итоги', { name: stage.name })}</div>
        <div className="ml-auto flex flex-wrap gap-2 font-mono text-xs">
          {RESULT_KEYS.map((k, i) => (
            <span key={k} className={clsx('rounded border px-1.5 py-0.5', counts[i] === RESULT_LIMIT[k] ? 'border-emerald/40 text-emerald' : counts[i] > RESULT_LIMIT[k] ? 'border-ruby/50 text-ruby' : 'border-line text-mute')}>
              {RESULT_LABEL[k]} {counts[i]}/{RESULT_LIMIT[k]}
            </span>
          ))}
        </div>
      </div>
      {!roster.length ? (
        <div className="text-sm text-mute">{tt('Сначала задайте состав этапа.')}</div>
      ) : (
        <div className="grid gap-1.5 md:grid-cols-2">
          {roster.map((id) => (
            <div key={id} className="flex items-center gap-2 rounded-md border border-line bg-ink px-2 py-1.5">
              <TeamLogo team={teamMap.get(id)} size={24} />
              <span className="min-w-0 flex-1 truncate text-sm font-semibold text-white">{teamMap.get(id)?.name}</span>
              <div className="flex gap-1">
                {RESULT_KEYS.map((k) => (
                  <button
                    key={k}
                    disabled={disabled}
                    onClick={() => setRes((r) => ({ ...r, [id]: k }))}
                    className={clsx(
                      'whitespace-nowrap rounded-md border px-1.5 py-1 font-mono text-[10px] font-bold',
                      res[id] === k
                        ? k === '3-0'
                          ? 'border-gold bg-gold/15 text-gold'
                          : k === 'advance'
                            ? 'border-emerald bg-emerald/15 text-emerald'
                            : k === '0-3'
                              ? 'border-ruby bg-ruby/15 text-ruby'
                              : 'border-fog/50 bg-white/10 text-fog'
                        : 'border-line text-mute hover:text-fog',
                    )}
                  >
                    {k === 'advance' ? (stage.variant === 'groups' ? tt('ПРОШЁЛ') : '3-1/3-2') : k === 'eliminated' ? 'OUT' : k}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="mt-3 flex items-center gap-3">
        <Button
          size="sm"
          disabled={disabled || !Object.keys(res).length}
          loading={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await api.admin.setSwissResults(stage.id, Object.entries(res).map(([team_id, bucket]) => ({ team_id, bucket })));
              toast(complete ? tt('Итоги этапа зафиксированы') : tt('Итоги сохранены (неполные)'), 'success');
              await reload();
            } catch (e) {
              fail(e);
            } finally {
              setBusy(false);
            }
          }}
        >{tt('Зафиксировать итоги')}</Button>
        {!complete && <span className="text-xs text-mute">{tt('Для расчёта нужно ровно 2 / 7 / 2 / 5.')}</span>}
      </div>
    </Panel>
  );
}

// =========================================================================== Плей-офф: победитель + счёт серии
/** Счёт матча за 3-е место: команды — проигравшие полуфиналов, на расчёт призов не влияет */
function ThirdPlaceEditor({ b, matches, teamMap, reload }: { b: TournamentBundle; matches: TournamentBundle['matches']; teamMap: Map<string, Team>; reload: () => Promise<void> }) {
  const { fail } = useApp();
  const t = b.tournament;
  const ids = thirdPlaceTeams(matches);
  const [score, setScore] = useState([t.third_score_a?.toString() ?? '', t.third_score_b?.toString() ?? '']);
  const commit = async () => {
    const [x, y] = score.map((v) => (v === '' ? null : Number(v)));
    if (x === (t.third_score_a ?? null) && y === (t.third_score_b ?? null)) return;
    try {
      await api.admin.saveTournament({ id: t.id, third_score_a: x, third_score_b: y });
      await reload();
    } catch (e) {
      fail(e);
    }
  };
  return (
    <div className="mt-4 max-w-xs">
      <div className="label mb-2">{tt('Матч за 3-е место')}</div>
      <div className="rounded border border-line bg-ink p-1.5">
        {ids.map((id, i) => (
          <div key={i} className="flex items-center gap-2 py-0.5 pl-1.5 text-sm text-fog">
            <TeamLogo team={id ? teamMap.get(id) : null} size={20} />
            <span className="min-w-0 flex-1 truncate">{id ? teamMap.get(id)?.name : tt('? Неизвестно')}</span>
            <input
              className="field num h-8 w-11 px-1 py-0 text-center"
              inputMode="numeric"
              value={score[i]}
              disabled={!ids[0] || !ids[1]}
              onChange={(e) => setScore(score.map((v, k) => (k === i ? e.target.value.replace(/\D/g, '').slice(0, 1) : v)))}
              onBlur={commit}
              aria-label={tt('Счёт серии')}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

function PlayoffResultRow({ m, teamMap, disabled, reload }: { m: TournamentBundle['matches'][number]; teamMap: Map<string, Team>; disabled: boolean; reload: () => Promise<void> }) {
  const { fail } = useApp();
  const [sa, setSa] = useState(m.score_a?.toString() ?? '');
  const [sb, setSb] = useState(m.score_b?.toString() ?? '');
  useEffect(() => {
    setSa(m.score_a?.toString() ?? '');
    setSb(m.score_b?.toString() ?? '');
  }, [m.score_a, m.score_b]);

  const commitScore = async () => {
    const a = sa === '' ? null : Number(sa);
    const b2 = sb === '' ? null : Number(sb);
    if (a === m.score_a && b2 === m.score_b) return;
    try {
      await api.admin.setMatchScore(m.id, a, b2);
      // победитель по счёту серии, если он однозначен
      if (a != null && b2 != null && a !== b2 && m.team_a && m.team_b) await api.admin.setMatchWinner(m.id, a > b2 ? m.team_a : m.team_b);
      await reload();
    } catch (e) {
      fail(e);
    }
  };

  return (
    <div className="rounded border border-line bg-ink p-1.5">
      {([
        [m.team_a, sa, setSa],
        [m.team_b, sb, setSb],
      ] as const).map(([tid, val, setVal], i) => (
        <div key={i} className="flex items-center gap-1.5">
          <button
            disabled={!tid || disabled}
            onClick={async () => {
              try {
                await api.admin.setMatchWinner(m.id, m.winner === tid ? null : tid);
                await reload();
              } catch (e) {
                fail(e);
              }
            }}
            className={clsx('flex min-w-0 flex-1 items-center gap-2 rounded px-1.5 py-1 text-left text-sm transition', m.winner && m.winner === tid ? 'bg-emerald/15 text-emerald' : 'text-fog hover:bg-white/5')}
          >
            <TeamLogo team={tid ? teamMap.get(tid) : null} size={20} />
            <span className="truncate">{tid ? teamMap.get(tid)?.name : tt('? Неизвестно')}</span>
          </button>
          <input
            className="field num h-8 w-11 px-1 py-0 text-center"
            inputMode="numeric"
            value={val}
            disabled={!tid || disabled}
            onChange={(e) => setVal(e.target.value.replace(/\D/g, '').slice(0, 2))}
            onBlur={commitScore}
            aria-label={tt('Счёт серии')}
          />
        </div>
      ))}
    </div>
  );
}

// =========================================================================== Матчи швейцарки / групп
const SWISS_POOLS = ['0:0', '1:0', '0:1', '2:0', '1:1', '0:2', '2:1', '1:2', '2:2'];

function SwissMatchesEditor({ stage, b, teamMap, roster, reload }: { stage: Stage; b: TournamentBundle; teamMap: Map<string, Team>; roster: string[]; reload: () => Promise<void> }) {
  const { toast, fail } = useApp();
  const groups = stage.variant === 'groups';
  const list = b.swissMatches.filter((m) => m.stage_id === stage.id);
  const blank = { id: '', team_a: '', team_b: '', score_a: '', score_b: '', rounds_a: '', rounds_b: '' };
  const [form, setForm] = useState({ ...blank, pool: groups ? 'A' : '0:0', best_of: '3' });
  const str = (v?: number | null) => v?.toString() ?? '';
  const [busy, setBusy] = useState(false);
  const settled = !!b.tournament.settled_at;
  const pools = groups ? [...new Set(['A', 'B', 'C', 'D', ...list.map((m) => m.pool)])] : SWISS_POOLS;
  const roundOf = (pool: string) => (groups ? 1 : pool.split(':').reduce((n, x) => n + Number(x), 0) + 1);

  const add = async () => {
    if (!form.team_a || !form.team_b || form.team_a === form.team_b) return toast(tt('Выберите две разные команды'), 'error');
    const sa = form.score_a === '' ? null : Number(form.score_a);
    const sb = form.score_b === '' ? null : Number(form.score_b);
    // раунды хранятся с миграции 0020: пока база их не знает, пустые значения не отправляем
    const filled = form.best_of !== '1' && form.rounds_a !== '' && form.rounds_b !== '';
    const known = list.some((m) => m.rounds_a !== undefined);
    const rounds = filled ? { rounds_a: Number(form.rounds_a), rounds_b: Number(form.rounds_b) } : known ? { rounds_a: null, rounds_b: null } : {};
    setBusy(true);
    try {
      await api.admin.saveSwissMatch({
        ...(form.id ? { id: form.id } : { ord: list.filter((m) => m.pool === form.pool).length }),
        stage_id: stage.id,
        round: roundOf(form.pool),
        pool: form.pool,
        team_a: form.team_a,
        team_b: form.team_b,
        score_a: sa,
        score_b: sb,
        ...rounds,
        best_of: Number(form.best_of) as SwissMatch['best_of'],
        winner: sa != null && sb != null && sa !== sb ? (sa > sb ? form.team_a : form.team_b) : null,
      });
      setForm({ ...form, ...blank });
      await reload();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-4 rounded border border-line bg-ink/40 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="label">{groups ? tt('Матчи групп') : tt('Матчи швейцарки · пулы 0:0 → 2:2')} · {list.length}</span>
        {!groups && (
          <Button
            size="sm"
            variant="outline"
            className="ml-auto"
            disabled={settled || !list.length}
            onClick={async () => {
              try {
                const r = await api.admin.deriveSwissResults(stage.id);
                toast(tt('Корзины пересчитаны: {count} команд{v}', { count: r.count, v: r.complete ? tt(' — все определены') : '' }), 'success');
                await reload();
              } catch (e) {
                fail(e);
              }
            }}
          >{tt('Корзины по матчам')}</Button>
        )}
      </div>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {pools
          .filter((p) => list.some((m) => m.pool === p))
          .map((p) => (
            <div key={p} className="rounded border border-line bg-carbon p-2">
              <div className="mb-1 font-mono text-[11px] font-bold text-gold">{groups ? tt('Группа {p}', { p }) : p}</div>
              {list
                .filter((m) => m.pool === p)
                .sort((x, y) => x.ord - y.ord)
                .map((m) => (
                  <div key={m.id} className="flex items-center gap-1.5 py-0.5 text-xs">
                    <TeamLogo team={teamMap.get(m.team_a)} size={18} />
                    <span className={clsx('w-10 truncate', m.winner === m.team_a ? 'text-white' : 'text-mute')}>{teamMap.get(m.team_a)?.tag}</span>
                    <span className="num font-bold text-fog">
                      {m.score_a ?? '–'}:{m.score_b ?? '–'}
                    </span>
                    <span className={clsx('w-10 truncate text-right', m.winner === m.team_b ? 'text-white' : 'text-mute')}>{teamMap.get(m.team_b)?.tag}</span>
                    <TeamLogo team={teamMap.get(m.team_b)} size={18} />
                    <button
                      type="button"
                      disabled={settled}
                      className={clsx('ml-auto px-1 hover:text-white', form.id === m.id ? 'text-gold' : 'text-mute')}
                      onClick={() => setForm({ id: m.id, pool: m.pool, team_a: m.team_a, team_b: m.team_b, score_a: str(m.score_a), score_b: str(m.score_b), rounds_a: str(m.rounds_a), rounds_b: str(m.rounds_b), best_of: String(m.best_of) })}
                    >
                      {tt('Изменить')}
                    </button>
                    <button
                      disabled={settled}
                      className="px-1 text-mute hover:text-ruby"
                      aria-label={tt('Удалить матч')}
                      onClick={async () => {
                        try {
                          await api.admin.deleteSwissMatch(m.id);
                          if (form.id === m.id) setForm({ ...form, ...blank });
                          await reload();
                        } catch (e) {
                          fail(e);
                        }
                      }}
                    >
                      ×
                    </button>
                  </div>
                ))}
            </div>
          ))}
      </div>
      {!settled && (
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <Field label={groups ? tt('Группа') : tt('Пул')}>
            {groups ? (
              <input className="field h-10 w-20 py-1" value={form.pool} maxLength={8} onChange={(e) => setForm({ ...form, pool: e.target.value.toUpperCase() })} />
            ) : (
              <select className="field h-10 w-24 py-1" value={form.pool} onChange={(e) => setForm({ ...form, pool: e.target.value })}>
                {SWISS_POOLS.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            )}
          </Field>
          {(['team_a', 'team_b'] as const).map((k, i) => (
            <Field key={k} label={i ? tt('Команда B') : tt('Команда A')}>
              <select className="field h-10 w-40 py-1" value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })}>
                <option value="">—</option>
                {roster.map((id) => (
                  <option key={id} value={id}>
                    {teamMap.get(id)?.name}
                  </option>
                ))}
              </select>
            </Field>
          ))}
          <Field label={tt('Счёт')}>
            <div className="flex items-center gap-1">
              <input className="field num h-10 w-14 py-1 text-center" inputMode="numeric" value={form.score_a} onChange={(e) => setForm({ ...form, score_a: e.target.value.replace(/\D/g, '') })} />
              <span className="text-mute">:</span>
              <input className="field num h-10 w-14 py-1 text-center" inputMode="numeric" value={form.score_b} onChange={(e) => setForm({ ...form, score_b: e.target.value.replace(/\D/g, '') })} />
            </div>
          </Field>
          {form.best_of !== '1' && (
            <Field label={tt('Раунды за серию')}>
              <div className="flex items-center gap-1">
                <input className="field num h-10 w-14 py-1 text-center" inputMode="numeric" value={form.rounds_a} aria-label={tt('Раунды команды A')} onChange={(e) => setForm({ ...form, rounds_a: e.target.value.replace(/\D/g, '').slice(0, 3) })} />
                <span className="text-mute">:</span>
                <input className="field num h-10 w-14 py-1 text-center" inputMode="numeric" value={form.rounds_b} aria-label={tt('Раунды команды B')} onChange={(e) => setForm({ ...form, rounds_b: e.target.value.replace(/\D/g, '').slice(0, 3) })} />
              </div>
            </Field>
          )}
          <Field label="Bo">
            <select className="field h-10 w-16 py-1" value={form.best_of} onChange={(e) => setForm({ ...form, best_of: e.target.value })}>
              <option>1</option>
              <option>3</option>
              <option>5</option>
            </select>
          </Field>
          <Button size="sm" loading={busy} onClick={add}>{form.id ? tt('Сохранить матч') : tt('+ Матч')}</Button>
          {form.id && <Button size="sm" variant="ghost" onClick={() => setForm({ ...form, ...blank })}>{tt('Отмена')}</Button>}
        </div>
      )}
    </div>
  );
}

// =========================================================================== предпросмотр тиров

/** Предпросмотр расчёта: сколько человек в каждом тире и сколько получит каждый (RPC admin_preview_settlement, без записи) */
function SettlementPreviewPanel({ tournamentId, settled }: { tournamentId: string; settled: boolean }) {
  const [n, setN] = useState(0);
  const p = useAsync(() => (n ? api.admin.previewSettlement(tournamentId) : Promise.resolve(null)), [tournamentId, n]);
  const d = p.data;
  return (
    <Panel className="p-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="label text-gold">{tt('Предпросмотр по тирам ошибок')}</div>
        <Button size="sm" variant="outline" className="ml-auto" loading={p.loading && !!n} onClick={() => setN((x) => x + 1)}>
          {d ? tt('Пересчитать предпросмотр') : tt('Показать предпросмотр')}
        </Button>
      </div>
      {!!p.error && <div className="mt-2 text-sm text-amber-100">{tt('Предпросмотр считает сервер (admin_preview_settlement) — доступен при подключённом Supabase.')}</div>}
      {d && (
        <div className="mt-3 space-y-2">
          {!d.results_complete && !settled && <div className="rounded border border-gold/40 bg-gold/10 px-3 py-1.5 text-xs text-amber-100">{tt('Итоги внесены не полностью — цифры предварительные.')}</div>}
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-mute">
            <span>{tr('VIP-участников: {v}', { v: <b className="num text-fog">{num(d.vip_entrants)}</b> })}</span>
            <span>{tr('Пул (RTP): {v}', { v: <b className="num text-fog">{money(d.tier_pool_cents)}</b> })}</span>
            <span>{tr('Перенос в тир 0: {v}', { v: <b className="num text-gold">{money(d.carryover_in_cents)}</b> })}</span>
            <span>{tr('Щитов сработает: {v}', { v: <b className="num text-sky">{d.shields}</b> })}</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="border-b border-line text-left">
                  <th className="label py-2 font-normal">{tt('Тир')}</th>
                  <th className="label py-2 text-right font-normal">{tt('Доля')}</th>
                  <th className="label py-2 text-right font-normal">{tt('Сумма тира')}</th>
                  <th className="label py-2 text-right font-normal">{tt('Человек')}</th>
                  <th className="label py-2 text-right font-normal">{tt('Каждому')}</th>
                  <th className="label py-2 pl-3 font-normal">{tt('Если пусто')}</th>
                </tr>
              </thead>
              <tbody>
                {d.distribution.tiers.map((t) => (
                  <tr key={t.errors} className="border-b border-line/50">
                    <td className="py-1.5 font-semibold" style={{ color: TIER_TONE[t.errors] }}>{tierLabel(t.errors)}</td>
                    <td className="num py-1.5 text-right text-fog">{num(t.pct)}%</td>
                    <td className="num py-1.5 text-right text-white">
                      {money(t.total_cents)}
                      {t.incoming_cents > 0 && <span className="ml-1 text-[11px] text-mute">(+{money(t.incoming_cents)})</span>}
                    </td>
                    <td className="num py-1.5 text-right text-fog">{t.winners}</td>
                    <td className="num py-1.5 text-right font-bold text-emerald">{t.winners ? money(t.share_cents) : '—'}</td>
                    <td className="py-1.5 pl-3 text-xs text-mute">
                      {t.winners ? '' : t.moved_to === 'carryover' ? tt('→ перенос {moved_cents}', { moved_cents: money(t.moved_cents) }) : tt('→ каскад в {v}', { v: tierLabel(t.errors + 1) })}
                    </td>
                  </tr>
                ))}
                <tr>
                  <td className="py-1.5 font-semibold text-mute">{tierLabel(5)}</td>
                  <td className="num py-1.5 text-right text-mute">0%</td>
                  <td className="py-1.5 text-right text-sky" colSpan={2}>{tr('+{five_error_bonus_points} очк. × выслуга', { five_error_bonus_points: num(d.five_error_bonus_points) })}</td>
                  <td className="num py-1.5 text-right text-fog">{tr('{five_error_count} чел.', { five_error_count: d.five_error_count })}</td>
                  <td />
                </tr>
              </tbody>
            </table>
          </div>
          <div className="grid grid-cols-3 gap-px overflow-hidden rounded border border-line bg-line text-xs">
            {(
              [
                [tt('Выплатится'), money(d.distribution.paid_cents), 'text-emerald'],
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
          <p className="text-[11px] text-mute">{tr('Сумма выплат + перенос ≤ пул + входящий перенос — проверяется в базе при расчёте. Вне пула: {non_club} (без подписки), более 5 ошибок: {beyond_five}.', { non_club: d.non_club, beyond_five: d.beyond_five })}</p>
        </div>
      )}
    </Panel>
  );
}

// =========================================================================== проталкивание стейджа

/**
 * Завершить стейдж и протолкнуть прошедшие команды в следующий (RPC advance_tournament_stage):
 * 3-0 и 3-1/3-2 этого этапа + приглашённые команды → состав следующего; следующий открывается до своего lock_at.
 */
function AdvancePanel({ stage, b, teams, teamMap, reload }: { stage: Stage; b: TournamentBundle; teams: Team[]; teamMap: Map<string, Team>; reload: () => Promise<void> }) {
  const { toast, fail } = useApp();
  const next = [...b.stages].filter((s) => s.ord > stage.ord).sort((a, c) => a.ord - c.ord)[0];
  const [invited, setInvited] = useState<string[]>([]);
  const [lockAt, setLockAt] = useState(next?.lock_at ?? '');
  const [openNext, setOpenNext] = useState(true);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const phase = stagePhase(stage);
  const settledT = !!b.tournament.settled_at;

  const results = b.swissResults.filter((r) => r.stage_id === stage.id);
  const advanced = results.filter((r) => r.bucket === '3-0' || r.bucket === 'advance').map((r) => r.team_id);
  const complete = stage.kind === 'swiss' ? results.length === stage.team_count : b.matches.filter((m) => m.stage_id === stage.id).every((m) => m.winner);
  const need = !next ? 0 : next.kind === 'swiss' ? next.team_count : b.matches.filter((m) => m.stage_id === next.id && m.round === 1).length * 2;
  const have = advanced.length + invited.length;
  // приглашаются команды, не игравшие этот этап
  const played = new Set(b.stageTeams.filter((x) => x.stage_id === stage.id).map((x) => x.team_id));
  const pool = teams.filter((t) => !played.has(t.id) && !invited.includes(t.id) && (!q || `${t.name} ${t.tag}`.toLowerCase().includes(q.toLowerCase())));

  if (phase === 'finished' || settledT) {
    return (
      <div className="mt-4 rounded border border-line bg-ink/50 px-3 py-2 text-xs text-mute">{tr('Этап завершён (FINISHED){v}.', { v: next ? tt(' · следующий: {next} — {short}', { next: stageLabel(b.stages, next), short: PHASE_META[stagePhase(next)].short }) : '' })}</div>
    );
  }

  const go = async () => {
    setBusy(true);
    try {
      if (next) {
        const r = await api.admin.advanceStage(stage.id, invited, lockAt || null, openNext);
        toast(tt('Проталкивание: {advanced} прошли + {invited} приглашены → {next}', { advanced: r.advanced, invited: r.invited, next: stageLabel(b.stages, next) }), 'success');
      } else {
        await api.admin.setStage(stage.id, 'settled');
        toast(tt('Этап завершён — можно запускать расчёт турнира'), 'success');
      }
      setInvited([]);
      await reload();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-4 rounded border border-gold/30 bg-gold/[0.04] p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="label text-gold">{next ? tt('Завершить и протолкнуть в «{next}»', { next: stageLabel(b.stages, next) }) : tt('Завершить последний этап')}</span>
        <span className="ml-auto text-xs text-mute">
          {phase === 'open' ? tt('Сначала дождитесь lock этапа') : complete ? tt('Итоги внесены ✓') : tt('Внесите итоги этапа (вкладка «Результаты и расчёт»)')}
        </span>
      </div>
      {next && stage.kind === 'swiss' && (
        <div className="mt-2 grid gap-3 lg:grid-cols-2">
          <div>
            <div className="mb-1 text-xs text-mute">{tr('Прошли (3-0 и 3-1/3-2): {v} · приглашены: {v2} · нужно: <0>{have}/{need}</0>', { v: <b className="num text-fog">{advanced.length}</b>, v2: <b className="num text-fog">{invited.length}</b>, have, need }, [<b className={clsx('num', have === need ? 'text-emerald' : 'text-gold')} />])}</div>
            <div className="flex flex-wrap gap-1">
              {advanced.map((id) => (
                <span key={id} className="inline-flex items-center gap-1 rounded-sm border border-emerald/30 bg-emerald/10 px-1.5 py-0.5 text-xs text-emerald">
                  <TeamLogo team={teamMap.get(id)} size={16} plate={false} /> {teamMap.get(id)?.tag}
                </span>
              ))}
              {invited.map((id) => (
                <button
                  key={id}
                  onClick={() => setInvited((x) => x.filter((y) => y !== id))}
                  className="inline-flex items-center gap-1 rounded-sm border border-sky/40 bg-sky/10 px-1.5 py-0.5 text-xs text-sky hover:border-ruby/60"
                  title={tt('Убрать приглашение')}
                >
                  <TeamLogo team={teamMap.get(id)} size={16} plate={false} /> {teamMap.get(id)?.tag} ✕
                </button>
              ))}
            </div>
          </div>
          <div>
            <input className="field h-10 py-1" placeholder={tt('Пригласить команду: поиск…')} value={q} onChange={(e) => setQ(e.target.value)} />
            <div className="mt-1 flex max-h-28 flex-wrap gap-1 overflow-y-auto">
              {pool.slice(0, 40).map((t) => (
                <button
                  key={t.id}
                  disabled={have >= need}
                  onClick={() => setInvited((x) => [...x, t.id])}
                  className="rounded-sm border border-line px-1.5 py-0.5 text-xs text-fog hover:border-sky/60 disabled:opacity-40"
                >
                  + {t.tag}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-end gap-3">
        {next && (
          <>
            <Field label={`Lock «${stageLabel(b.stages, next)}»`}>
              <input type="datetime-local" className="field" value={toLocalInput(lockAt)} onChange={(e) => setLockAt(fromLocalInput(e.target.value))} />
            </Field>
            <label className="flex items-center gap-2 pb-3 text-sm text-fog">{tr('{v}Сразу открыть приём (OPEN)', { v: <input type="checkbox" className="h-4 w-4 accent-[#F59E0B]" checked={openNext} onChange={(e) => setOpenNext(e.target.checked)} /> })}</label>
          </>
        )}
        <Button className="ml-auto" loading={busy} disabled={phase === 'open' || !complete || (!!next && stage.kind === 'swiss' && have !== need)} onClick={go}>
          {next ? tt('Зафиксировать итоги и протолкнуть') : tt('Зафиксировать итоги (FINISHED)')}
        </Button>
      </div>
    </div>
  );
}
