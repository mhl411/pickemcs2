import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { useEffect, useMemo, useState } from 'react';
import { rawApi as api } from '../lib/api';
import { useAsync } from '../hooks/useAsync';
import { Badge, Button, Empty, LoadError, Loader, Panel, SectionTitle, Tabs } from '../components/ui';
import { dateTime } from '../lib/format';
import type { Tournament } from '../lib/types';
import { t as tt, tr } from '../i18n';
import { BonusAnswers, BonusEditor } from './tournaments/Bonus';
import { PlayoffResults } from './tournaments/Playoffs';
import { Settlement } from './tournaments/Settlement';
import { StageCard } from './tournaments/StageCard';
import { SwissResults } from './tournaments/SwissResults';
import { TournamentForm } from './tournaments/TournamentForm';

type Sub = 'main' | 'stages' | 'bonus' | 'results';
const statusText = (t: Tournament) => ({ draft: tt('Черновик'), upcoming: tt('Скоро старт'), live: tt('Идёт'), finished: tt('Завершён') })[t.status];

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

  // дедлайн наступает и без действий админа: фазы этапов и доступность кнопок пересчитываются сами
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 15_000);
    return () => clearInterval(id);
  }, []);

  const teamMap = useMemo(() => new Map((teams.data ?? []).map((t) => [t.id, t])), [teams.data]);

  if (!list.data) return list.error ? <LoadError error={list.error} retry={list.reload} /> : <Loader />;

  const b = bundle.data;
  // список слева показывает статус и «рассчитан»: обновляем его вместе с турниром
  const reload = () => Promise.all([bundle.reload(), list.reload()]);

  return (
    <div className="space-y-3">
      <SectionTitle
        kicker={tt('Конструктор')}
        title={tt('Турниры / Pick\'Em')}
        right={
          <div className="flex flex-wrap items-center gap-2">
            <Link to="/admin/tournaments/teams" className="inline-flex h-11 items-center rounded border border-line px-3 text-xs font-bold uppercase tracking-wider text-fog hover:border-gold/60">
              {tt('База команд')}
            </Link>
            <Button
              onClick={() => {
                setCreating(true);
                setSlug(null);
                setSub('main');
              }}
            >
              {tt('+ Новый турнир')}
            </Button>
          </div>
        }
      />
      {!!teams.error && <LoadError error={teams.error} retry={teams.reload} title={tt('Не загрузился справочник команд')} />}
      {!!seasons.error && <LoadError error={seasons.error} retry={seasons.reload} title={tt('Не загрузились сезоны')} />}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[280px_minmax(0,1fr)]">
        <Panel className="h-fit max-h-64 overflow-y-auto p-2 lg:max-h-none">
          {list.data.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-current={slug === t.slug}
              onClick={() => {
                setCreating(false);
                setSlug(t.slug);
              }}
              className={clsx('flex w-full flex-col items-start rounded px-3 py-2.5 text-left transition', slug === t.slug ? 'bg-gold/10 ring-1 ring-inset ring-gold/50' : 'hover:bg-white/5')}
            >
              <span className="font-bold text-white">{t.name}</span>
              <span className="mt-0.5 flex gap-2 text-xs text-mute">
                {statusText(t)}
                {t.is_vip && <span className="text-gold">VIP</span>}
                {t.settled_at && <span className="text-emerald">{tt('Рассчитан')}</span>}
              </span>
            </button>
          ))}
          {!list.data.length && <div className="p-3 text-sm text-mute">{tt('Турниров пока нет')}</div>}
        </Panel>

        <div className="min-w-0">
          {creating ? (
            <Panel corners className="p-4">
              <TournamentForm
                seasons={seasons.data ?? []}
                onSaved={async (t) => {
                  await list.reload();
                  setCreating(false);
                  setSlug(t.slug);
                  setSub('stages');
                }}
              />
            </Panel>
          ) : !b ? (
            bundle.error ? (
              <LoadError error={bundle.error} retry={bundle.reload} />
            ) : bundle.loading ? (
              <Loader />
            ) : (
              <Empty title={tt('Выберите турнир')} />
            )
          ) : (
            // key: черновики форм не переходят от одного турнира к другому
            <div key={b.tournament.id} className="space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <h3 className="font-display text-lg leading-none text-white">{b.tournament.name}</h3>
                {b.tournament.settled_at && <Badge className="border-emerald/40 bg-emerald/10 text-emerald">{tr('Рассчитан {settled_at}', { settled_at: dateTime(b.tournament.settled_at) })}</Badge>}
              </div>
              {!!bundle.error && <LoadError error={bundle.error} retry={bundle.reload} title={tt('Не удалось обновить: на экране прежние данные')} />}
              <Tabs<Sub>
                value={sub}
                onChange={setSub}
                items={[
                  { key: 'main', label: tt('Основное') },
                  { key: 'stages', label: tt('Этапы и команды') },
                  { key: 'bonus', label: tt('Бонусные вопросы'), badge: <span className="num text-[11px] text-mute">{b.questions.length}</span> },
                  { key: 'results', label: tt('Результаты и расчёт') },
                ]}
              />
              {sub === 'main' && (
                <Panel className="p-4">
                  <TournamentForm
                    t={b.tournament}
                    stages={b.stages}
                    seasons={seasons.data ?? []}
                    onSaved={async (t) => {
                      if (t.slug === slug) return void (await reload());
                      await list.reload();
                      setSlug(t.slug);
                    }}
                    onDeleted={async () => {
                      await list.reload();
                      setSlug(null);
                    }}
                  />
                </Panel>
              )}
              {sub === 'stages' && b.stages.map((s) => <StageCard key={s.id} stage={s} b={b} teams={teams.data ?? []} teamMap={teamMap} reload={reload} />)}
              {sub === 'bonus' && <BonusEditor b={b} reload={reload} />}
              {sub === 'results' && (
                <>
                  {b.stages.map((s) => (s.kind === 'swiss' ? <SwissResults key={s.id} stage={s} b={b} teamMap={teamMap} reload={reload} /> : <PlayoffResults key={s.id} stage={s} b={b} teamMap={teamMap} reload={reload} />))}
                  <BonusAnswers b={b} reload={reload} />
                  <Settlement b={b} reload={reload} />
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
