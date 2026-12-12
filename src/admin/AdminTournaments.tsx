import clsx from 'clsx';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { Badge, Button, Empty, Field, Loader, Modal, Panel, SectionTitle, Tabs, Toggle } from '../components/ui';
import { TeamLogo } from '../components/TeamLogo';
import { RESULT_LABEL, ROUND_LABEL } from '../lib/constants';
import { ask, dateTime, fromLocalInput, money, num, toLocalInput } from '../lib/format';
import type { ResultBucket, Season, SettleSummary, Stage, StageStatus, Team, Tournament, TournamentBundle, TournamentStatus } from '../lib/types';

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
        kicker="Конструктор"
        title="Турниры / Pick'Em"
        right={
          <Button
            onClick={() => {
              setCreating(true);
              setSlug(null);
              setSub('main');
            }}
          >
            + Новый турнир
          </Button>
        }
      />
      <div className="grid gap-3 lg:grid-cols-[280px_minmax(0,1fr)]">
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
          {!list.data?.length && <div className="p-3 text-sm text-mute">Турниров пока нет</div>}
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
            bundle.loading ? <Loader /> : <Empty title="Выберите турнир" />
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <h3 className="font-display text-lg leading-none text-white">{bundle.data.tournament.name}</h3>
                {bundle.data.tournament.settled_at && <Badge className="border-emerald/40 bg-emerald/10 text-emerald">Рассчитан {dateTime(bundle.data.tournament.settled_at)}</Badge>}
              </div>
              <Tabs<Sub>
                value={sub}
                onChange={setSub}
                items={[
                  { key: 'main', label: 'Основное' },
                  { key: 'stages', label: 'Этапы и команды' },
                  { key: 'bonus', label: 'Бонусные вопросы', badge: <span className="font-mono text-[10px] text-mute">{bundle.data.questions.length}</span> },
                  { key: 'results', label: 'Результаты и расчёт' },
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
      base_prize_cents: 100000,
      grand_pool_pct: 60,
      master_pool_pct: 25,
      is_vip: false,
      location: '',
      logo_url: '',
    },
  );
  const [busy, setBusy] = useState(false);
  const pool = useAsync(() => (t ? api.getPool(t.id) : Promise.resolve(null)), [t?.id]);
  const set = (p: Partial<Tournament>) => setF((x) => ({ ...x, ...p }));
  const seasonPct = 100 - Number(f.grand_pool_pct ?? 0) - Number(f.master_pool_pct ?? 0);

  const save = async () => {
    setBusy(true);
    try {
      const saved = await api.admin.saveTournament({
        ...f,
        slug: (f.slug || f.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
        logo_url: f.logo_url || null,
        location: f.location || null,
      });
      toast(t ? 'Турнир сохранён' : 'Турнир создан: этапы и сетка плей-офф добавлены автоматически', 'success');
      await onSaved(saved);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      {!t && <div className="label text-gold">Новый турнир</div>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Field label="Название">
          <input className="field" value={f.name ?? ''} onChange={(e) => set({ name: e.target.value })} />
        </Field>
        <Field label="Slug (URL)" hint="латиница, цифры, дефис">
          <input className="field font-mono" value={f.slug ?? ''} onChange={(e) => set({ slug: e.target.value })} placeholder="winter-clash-2027" />
        </Field>
        <Field label="Логотип (URL)">
          <input className="field" value={f.logo_url ?? ''} onChange={(e) => set({ logo_url: e.target.value })} />
        </Field>
        <Field label="Локация / формат">
          <input className="field" value={f.location ?? ''} onChange={(e) => set({ location: e.target.value })} />
        </Field>
        <Field label="Сезон">
          <select className="field" value={f.season_id ?? ''} onChange={(e) => set({ season_id: e.target.value || null })}>
            <option value="">— без сезона —</option>
            {seasons.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Статус">
          <select className="field" value={f.status} onChange={(e) => set({ status: e.target.value as TournamentStatus })}>
            <option value="draft">Черновик (скрыт)</option>
            <option value="upcoming">Скоро старт</option>
            <option value="live">Идёт</option>
            <option value="finished">Завершён</option>
          </select>
        </Field>
        <Field label="Старт" hint={t ? 'Дедлайны этапов меняются во вкладке «Этапы»' : 'Дедлайны этапов: старт, +4 и +8 дней'}>
          <input type="datetime-local" className="field" value={toLocalInput(f.starts_at)} onChange={(e) => set({ starts_at: fromLocalInput(e.target.value) })} />
        </Field>
        <Field label="Окончание">
          <input type="datetime-local" className="field" value={toLocalInput(f.ends_at)} onChange={(e) => set({ ends_at: fromLocalInput(e.target.value) })} />
        </Field>
      </div>

      <div className="rounded-md border border-line bg-ink/60 p-4">
        <div className="label mb-3 text-gold">Призовой пул турнира</div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Базовый фонд, USD">
            <input
              className="field"
              inputMode="decimal"
              value={(f.base_prize_cents ?? 0) / 100}
              onChange={(e) => set({ base_prize_cents: Math.round(Number(e.target.value) * 100) || 0 })}
            />
          </Field>
          <Field label="Grand Pool, %" hint="0 ошибок">
            <input className="field" inputMode="decimal" value={f.grand_pool_pct ?? 0} onChange={(e) => set({ grand_pool_pct: Number(e.target.value) || 0 })} />
          </Field>
          <Field label="Master Pool, %" hint="1 ошибка">
            <input className="field" inputMode="decimal" value={f.master_pool_pct ?? 0} onChange={(e) => set({ master_pool_pct: Number(e.target.value) || 0 })} />
          </Field>
        </div>
        {pool.data && (
          <div className="mt-3 grid grid-cols-2 gap-px overflow-hidden rounded border border-line bg-line text-xs sm:grid-cols-4">
            {(
              [
                ['Пул сейчас', money(pool.data.total_cents), 'text-white'],
                ['Отчисления подписок', money(pool.data.contributions_cents), 'text-emerald'],
                ['Grand / Master', `${money(pool.data.grand_cents)} / ${money(pool.data.master_cents)}`, 'text-gold'],
                ['Сетки', num(pool.data.entries), 'text-fog'],
              ] as const
            ).map(([k, v, c]) => (
              <div key={k} className="bg-carbon px-3 py-2">
                <div className="text-mute">{k}</div>
                <div className={clsx('num mt-0.5 font-bold', c)}>{v}</div>
              </div>
            ))}
          </div>
        )}
        <div className={clsx('mt-2 text-xs', seasonPct < 0 ? 'text-ruby' : 'text-mute')}>
          Остаток в сезонный фонд: <b>{num(seasonPct)}%</b>. К базе автоматически добавляются отчисления от подписок.
        </div>
        <div className="mt-3">
          <Toggle checked={!!f.is_vip} onChange={(v) => set({ is_vip: v })} label="Закрытый VIP-турнир (только Legend, повышенный множитель очков)" />
        </div>
      </div>

      <div className="sticky bottom-0 z-10 -mx-4 -mb-4 flex flex-wrap justify-between gap-2 border-t border-line bg-carbon px-4 py-3">
        {t && onDeleted ? (
          <Button
            variant="danger"
            size="sm"
            disabled={!!t.settled_at}
            onClick={async () => {
              if (!ask(`Удалить турнир «${t.name}» со всеми этапами и прогнозами?`)) return;
              try {
                await api.admin.deleteTournament(t.id);
                toast('Турнир удалён', 'success');
                await onDeleted();
              } catch (e) {
                fail(e);
              }
            }}
          >
            Удалить турнир
          </Button>
        ) : (
          <span />
        )}
        <Button loading={busy} disabled={!f.name || seasonPct < 0} onClick={save}>
          {t ? 'Сохранить' : 'Создать турнир'}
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
  const [meta, setMeta] = useState({ name: stage.name, lock_at: stage.lock_at, status: stage.status });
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
        <Badge className="border-gold/40 bg-gold/10 text-gold">Stage {stage.ord}</Badge>
        <Field label="Название" className="min-w-[220px] flex-1">
          <input className="field" value={meta.name} onChange={(e) => setMeta({ ...meta, name: e.target.value })} />
        </Field>
        <Field label="Lock (дедлайн)">
          <input type="datetime-local" className="field" value={toLocalInput(meta.lock_at)} onChange={(e) => setMeta({ ...meta, lock_at: fromLocalInput(e.target.value) })} />
        </Field>
        <Field label="Статус">
          <select className="field" value={meta.status} onChange={(e) => setMeta({ ...meta, status: e.target.value as StageStatus })}>
            <option value="draft">draft — скрыт</option>
            <option value="open">open — приём прогнозов</option>
            <option value="locked">locked — закрыт</option>
            <option value="settled" disabled>
              settled — рассчитан
            </option>
          </select>
        </Field>
        <Button variant="outline" loading={busy === 'meta'} onClick={() => run('meta', () => api.admin.saveStage(stage.id, meta), 'Этап сохранён')}>
          Сохранить
        </Button>
      </div>

      {stage.kind === 'swiss' ? (
        <div className="mt-5 grid gap-4 xl:grid-cols-2">
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="label">Состав этапа (порядок = посев)</span>
              <span className={clsx('font-mono text-sm font-bold', roster.length === 16 ? 'text-emerald' : 'text-gold')}>{roster.length}/16</span>
            </div>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 xl:grid-cols-2 2xl:grid-cols-4">
              {roster.map((id, i) => (
                <button
                  key={id}
                  onClick={() => setRoster(roster.filter((x) => x !== id))}
                  className="group flex items-center gap-2 rounded-lg border border-line bg-ink px-2 py-1.5 text-left text-xs hover:border-ruby/60"
                  title="Убрать из этапа"
                >
                  <span className="w-4 font-mono text-mute">{i + 1}</span>
                  <TeamLogo team={teamMap.get(id)} size={22} />
                  <span className="truncate font-semibold text-white">{teamMap.get(id)?.tag}</span>
                  <span className="ml-auto text-mute group-hover:text-ruby">×</span>
                </button>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" loading={busy === 'roster'} disabled={roster.length > 16} onClick={() => run('roster', () => api.admin.setStageTeams(stage.id, roster), 'Состав сохранён')}>
                Сохранить состав
              </Button>
              {advancedFromPrev.length > 0 && (
                <Button size="sm" variant="outline" onClick={() => setRoster([...new Set([...roster, ...advancedFromPrev])].slice(0, 16))}>
                  + Прошедшие из Stage {stage.ord - 1} ({advancedFromPrev.length})
                </Button>
              )}
              {roster.length > 0 && (
                <Button size="sm" variant="ghost" onClick={() => setRoster([])}>
                  Очистить
                </Button>
              )}
            </div>
          </div>
          <div>
            <div className="mb-2 flex items-center gap-2">
              <span className="label">Справочник — клик добавляет</span>
              <input className="field ml-auto h-9 w-44 py-1 text-sm" placeholder="Поиск" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <div className="grid max-h-72 grid-cols-2 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-3">
              {pool.map((t) => (
                <button
                  key={t.id}
                  disabled={roster.length >= 16}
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
      ) : (
        <div className="mt-5">
          <div className="label mb-2">Пары четвертьфиналов</div>
          <div className="grid gap-3 md:grid-cols-2">
            {matches.map((m, i) => (
              <div key={m.id} className="flex items-center gap-2 rounded-md border border-line bg-ink p-2">
                <span className="w-10 font-mono text-xs text-mute">QF{m.slot}</span>
                {[0, 1].map((side) => (
                  <select
                    key={side}
                    className="field h-10 py-1 text-sm"
                    value={pairs[i]?.[side] ?? ''}
                    onChange={(e) => setPairs(pairs.map((p, j) => (j === i ? (side === 0 ? [e.target.value, p[1]] : [p[0], e.target.value]) : p)))}
                    aria-label={`QF${m.slot} команда ${side + 1}`}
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
                'Пары плей-офф сохранены',
              )
            }
          >
            Сохранить пары
          </Button>
        </div>
      )}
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
      {!b.questions.length && <Empty title="Вопросов нет">Добавьте 3–5 вопросов: MVP, карта с наибольшим числом раундов, овертаймы в финале…</Empty>}
      <Button
        variant="outline"
        disabled={settled}
        onClick={() =>
          act(
            () =>
              api.admin.saveQuestion({
                tournament_id: b.tournament.id,
                prompt: 'Новый вопрос',
                points: 3,
                ord: b.questions.length + 1,
                lock_at: firstLock,
              }),
            'Вопрос добавлен',
          )
        }
      >
        + Вопрос
      </Button>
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
        <Field label="Вопрос" className="min-w-[240px] flex-1">
          <input className="field" value={f.prompt} disabled={disabled} onChange={(e) => setF({ ...f, prompt: e.target.value })} />
        </Field>
        <Field label="Очки">
          <input className="field w-20" inputMode="numeric" disabled={disabled} value={f.points} onChange={(e) => setF({ ...f, points: Number(e.target.value) || 0 })} />
        </Field>
        <Field label="Lock">
          <input type="datetime-local" className="field" disabled={disabled} value={toLocalInput(f.lock_at)} onChange={(e) => setF({ ...f, lock_at: fromLocalInput(e.target.value) })} />
        </Field>
        <Button size="sm" variant="outline" disabled={!dirty || disabled} onClick={() => act(() => api.admin.saveQuestion({ id: q.id, ...f }), 'Вопрос сохранён')}>
          Сохранить
        </Button>
        <Button size="sm" variant="ghost" className="text-ruby" disabled={disabled} onClick={() => ask("Удалить вопрос?") && act(() => api.admin.deleteQuestion(q.id), 'Вопрос удалён')}>
          Удалить
        </Button>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {q.options.map((o) => (
          <span key={o.id} className="inline-flex items-center gap-1 rounded-lg border border-line bg-ink py-1 pl-3 pr-1 text-sm text-fog">
            {o.label}
            <button disabled={disabled} className="grid h-6 w-6 place-items-center rounded text-mute hover:bg-white/10 hover:text-ruby" onClick={() => act(() => api.admin.deleteOption(o.id))} aria-label={`Удалить вариант ${o.label}`}>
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
          <input className="field h-9 w-44 py-1 text-sm" placeholder="Новый вариант" value={opt} disabled={disabled} onChange={(e) => setOpt(e.target.value)} />
          <Button size="sm" variant="outline" type="submit" disabled={disabled || !opt.trim()}>
            +
          </Button>
        </form>
      </div>
    </Panel>
  );
}

// =========================================================================== Результаты и расчёт
const RESULT_KEYS: ResultBucket[] = ['3-0', 'advance', '0-3', 'eliminated'];
const RESULT_LIMIT: Record<ResultBucket, number> = { '3-0': 2, advance: 7, '0-3': 2, eliminated: 5 };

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

  const checks = [
    { ok: b.stages.every((s) => Date.now() >= Date.parse(s.lock_at)), label: 'Все этапы прошли дедлайн (lock)' },
    ...swissStages.map((s) => ({
      ok: b.swissResults.filter((r) => r.stage_id === s.id).length === 16,
      label: `${s.name}: итоги 2 / 7 / 2 / 5`,
    })),
    { ok: matches.length === 7 && matches.every((m) => m.winner), label: 'Плей-офф: все 7 победителей' },
    { ok: b.questions.every((q) => q.is_void || q.correct_option_id), label: 'Бонусы: ответы отмечены' },
    { ok: !!b.tournament.season_id, label: 'Турнир привязан к сезону' },
  ];
  const ready = checks.every((c) => c.ok);

  const settle = async () => {
    setBusy(true);
    try {
      const s = await api.admin.settleTournament(b.tournament.id);
      setSummary(s);
      toast(s.already_settled ? 'Турнир уже был рассчитан' : 'Расчёт выполнен, призы начислены', 'success');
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
          <div className="label mb-3 text-gold">{playoffStage.name}: победители матчей</div>
          <div className="grid gap-4 md:grid-cols-3">
            {([1, 2, 3] as const).map((round) => (
              <div key={round} className="space-y-2">
                <div className="label">{ROUND_LABEL[round]}</div>
                {matches
                  .filter((m) => m.round === round)
                  .sort((a, c) => a.slot - c.slot)
                  .map((m) => (
                    <div key={m.id} className="rounded-md border border-line bg-ink p-1.5">
                      {[m.team_a, m.team_b].map((tid, i) => (
                        <button
                          key={i}
                          disabled={!tid || settled}
                          onClick={async () => {
                            try {
                              await api.admin.setMatchWinner(m.id, m.winner === tid ? null : tid);
                              await reload();
                            } catch (e) {
                              fail(e);
                            }
                          }}
                          className={clsx(
                            'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm transition',
                            m.winner && m.winner === tid ? 'bg-emerald/15 text-emerald' : 'text-fog hover:bg-white/5',
                          )}
                        >
                          <TeamLogo team={tid ? teamMap.get(tid) : null} size={22} />
                          <span className="truncate">{tid ? teamMap.get(tid)?.name : 'TBD'}</span>
                          {m.winner && m.winner === tid && <span className="ml-auto font-mono text-[10px] font-bold">WIN</span>}
                        </button>
                      ))}
                    </div>
                  ))}
              </div>
            ))}
          </div>
          <p className="mt-2 text-xs text-mute">Победитель автоматически переходит в следующий раунд (серверный триггер); смена исхода сбрасывает зависимые матчи.</p>
        </Panel>
      )}

      {b.questions.length > 0 && (
        <Panel className="p-4">
          <div className="label mb-3 text-gold">Ответы на бонусные вопросы</div>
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
                  {q.is_void ? 'Аннулирован' : 'Аннулировать'}
                </button>
              </div>
            ))}
          </div>
        </Panel>
      )}

      {/* ---- Расчёт ---- */}
      <Panel corners className="p-4">
        <div className="flex flex-wrap items-start gap-5">
          <div className="min-w-0 flex-1">
            <div className="label mb-2 text-gold">Расчёт результатов и начисление призов</div>
            <ul className="grid gap-1.5 text-sm sm:grid-cols-2">
              {checks.map((c) => (
                <li key={c.label} className={c.ok ? 'text-emerald' : 'text-mute'}>
                  {c.ok ? '✓' : '○'} {c.label}
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs leading-relaxed text-mute">
              Выполняется одной транзакцией в Postgres (<code className="font-mono">settle_tournament</code>): очки, «Щит от ошибки», множители выслуги, деление Grand и
              Master Pool, перенос остатка в сезонный фонд. Повторный запуск идемпотентен — призы не начисляются дважды.
            </p>
          </div>
          <Button size="lg" disabled={!ready || settled} onClick={() => setSettleOpen(true)}>
            {settled ? 'Рассчитан' : 'Запустить расчёт'}
          </Button>
        </div>
        {summary && <SummaryView s={summary} />}
      </Panel>

      <Modal open={settleOpen} onClose={() => setSettleOpen(false)} title="Подтвердите расчёт турнира">
        <p className="text-sm leading-relaxed text-fog">
          После расчёта результаты турнира блокируются, а призы зачисляются на балансы участников. Введите slug турнира{' '}
          <code className="rounded bg-ink px-1.5 py-0.5 font-mono text-gold">{b.tournament.slug}</code> для подтверждения.
        </p>
        <input className="field mt-4 font-mono" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} autoFocus />
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setSettleOpen(false)}>
            Отмена
          </Button>
          <Button loading={busy} disabled={confirmText !== b.tournament.slug} onClick={settle}>
            Рассчитать и начислить
          </Button>
        </div>
      </Modal>
    </div>
  );
}

function SummaryView({ s }: { s: SettleSummary }) {
  const rows: [string, string][] = [
    ['Прогнозов', num(s.entries ?? 0)],
    ['С подпиской', num(s.club_entries ?? 0)],
    ['Пул', money(s.pool_cents ?? 0)],
    ['Grand: победителей', `${s.grand_winners ?? 0} · ${money(s.grand_cents ?? 0)}`],
    ['Master: победителей', `${s.master_winners ?? 0} · ${money(s.master_cents ?? 0)}`],
    ['В сезонный фонд', money(s.rollover_cents ?? 0)],
    ['Щитов применено', num(s.shields_used ?? 0)],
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

  const counts = RESULT_KEYS.map((k) => Object.values(res).filter((v) => v === k).length);
  const complete = RESULT_KEYS.every((k, i) => counts[i] === RESULT_LIMIT[k]);

  return (
    <Panel className="p-4">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <div className="label text-gold">{stage.name}: фактические итоги</div>
        <div className="ml-auto flex flex-wrap gap-2 font-mono text-xs">
          {RESULT_KEYS.map((k, i) => (
            <span key={k} className={clsx('rounded border px-1.5 py-0.5', counts[i] === RESULT_LIMIT[k] ? 'border-emerald/40 text-emerald' : counts[i] > RESULT_LIMIT[k] ? 'border-ruby/50 text-ruby' : 'border-line text-mute')}>
              {RESULT_LABEL[k]} {counts[i]}/{RESULT_LIMIT[k]}
            </span>
          ))}
        </div>
      </div>
      {!roster.length ? (
        <div className="text-sm text-mute">Сначала задайте состав этапа.</div>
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
                    {k === 'advance' ? '3-1/3-2' : k === 'eliminated' ? 'OUT' : k}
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
              toast(complete ? 'Итоги этапа зафиксированы' : 'Итоги сохранены (неполные)', 'success');
              await reload();
            } catch (e) {
              fail(e);
            } finally {
              setBusy(false);
            }
          }}
        >
          Зафиксировать итоги
        </Button>
        {!complete && <span className="text-xs text-mute">Для расчёта нужно ровно 2 / 7 / 2 / 5.</span>}
      </div>
    </Panel>
  );
}
