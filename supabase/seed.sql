-- =====================================================================
-- CS2 Pick'Em Club — демо-данные (supabase db reset применяет автоматически)
-- Эмблемы команд генерируются интерфейсом из тега и цвета; logo_url можно задать в админке.
-- =====================================================================

insert into public.club_settings (id, pool_contribution_pct, renewal_grace_days, min_withdrawal_cents, max_open_withdrawals)
values (1, 0, 3, 1000, 1)
on conflict (id) do nothing;

insert into public.tenure_tiers (tier, title, min_months, season_bonus_pct, shields_per_season, priority_payout, vip_access, gold_frame) values
  ('contender', 'Contender',    1,  0, 0, false, false, false),
  ('veteran',   'Veteran',      2, 10, 0, true,  false, false),
  ('elite',     'Elite',        4, 20, 1, true,  false, false),
  ('legend',    'Major Legend', 7, 30, 1, true,  true,  true)
on conflict (tier) do nothing;

insert into public.subscription_plans (code, title, price_cents, currency, period_months, sort) values
  ('club-monthly', 'Клубная подписка · месяц', 1999, 'USD', 1, 1)
on conflict (code) do nothing;

insert into public.teams (name, tag, region, color) values
  ('Vitality',       'VIT',  'EU',   '#F5C400'),
  ('MOUZ',           'MOUZ', 'EU',   '#E3001B'),
  ('Team Spirit',    'TS',   'CIS',  '#C9C9C9'),
  ('Natus Vincere',  'NAVI', 'CIS',  '#FFE600'),
  ('FaZe Clan',      'FAZE', 'EU',   '#EF2E35'),
  ('G2 Esports',     'G2',   'EU',   '#F4F4F4'),
  ('The MongolZ',    'MGLZ', 'ASIA', '#F59E0B'),
  ('Aurora',         'AUR',  'EU',   '#7C3AED'),
  ('FURIA',          'FUR',  'SA',   '#D4D4D4'),
  ('Falcons',        'FLC',  'MENA', '#10B981'),
  ('Astralis',       'AST',  'EU',   '#E11D48'),
  ('Team Liquid',    'TL',   'NA',   '#2563EB'),
  ('3DMAX',          '3DM',  'EU',   '#38BDF8'),
  ('paiN Gaming',    'PAIN', 'SA',   '#DC2626'),
  ('Virtus.pro',     'VP',   'CIS',  '#F97316'),
  ('HEROIC',         'HER',  'EU',   '#FACC15'),
  ('Complexity',     'COL',  'NA',   '#1D4ED8'),
  ('MIBR',           'MIBR', 'SA',   '#60A5FA'),
  ('Legacy',         'LGC',  'SA',   '#22C55E'),
  ('BIG',            'BIG',  'EU',   '#0EA5E9'),
  ('GamerLegion',    'GL',   'EU',   '#EAB308'),
  ('Eternal Fire',   'EF',   'EU',   '#EF4444'),
  ('Lynn Vision',    'LVG',  'ASIA', '#A855F7'),
  ('TYLOO',          'TYL',  'ASIA', '#F43F5E'),
  ('NRG',            'NRG',  'NA',   '#FB923C'),
  ('B8',             'B8',   'CIS',  '#84CC16'),
  ('Wildcard',       'WC',   'NA',   '#14B8A6'),
  ('M80',            'M80',  'NA',   '#F472B6'),
  ('Imperial',       'IMP',  'SA',   '#A3A3A3'),
  ('FlyQuest',       'FLY',  'OCE',  '#16A34A'),
  ('OG',             'OG',   'EU',   '#38BDF8'),
  ('SAW',            'SAW',  'EU',   '#E879F9')
on conflict (name) do nothing;

insert into public.seasons (name, starts_at, ends_at, status, prize_fund_cents, prize_note)
select 'Сезон 1 · Зима 2026/27', date_trunc('month', now()), date_trunc('month', now()) + interval '4 months', 'active', 250000,
       'Чемпион сезона получает 35% фонда и золотую рамку профиля. Призы топ-10 зачисляются на баланс сразу после расчёта сезона.'
where not exists (select 1 from public.seasons);

-- Турнир: создание через триггер добавляет 3 этапа и сетку плей-офф
insert into public.tournaments (season_id, slug, name, location, status, starts_at, ends_at, base_prize_cents)
select s.id, 'winter-clash-2026', 'Winter Clash 2026', 'LAN · Арена', 'upcoming',
       now() + interval '3 days', now() + interval '14 days', 0
  from public.seasons s
 where not exists (select 1 from public.tournaments where slug = 'winter-clash-2026')
 order by s.starts_at desc limit 1;

update public.stages s set status = 'open'
  from public.tournaments t
 where t.id = s.tournament_id and t.slug = 'winter-clash-2026';

-- Формат major: Stage 1, 2, 3 (швейцарка) + Playoffs (ord 4) — создаются триггером
-- Stage 1 — 16 команд
insert into public.stage_teams (stage_id, team_id, seed)
select s.id, tm.id, x.seed
  from public.stages s
  join public.tournaments t on t.id = s.tournament_id and t.slug = 'winter-clash-2026' and s.ord = 1
  join (values ('3DM',1),('PAIN',2),('VP',3),('HER',4),('COL',5),('MIBR',6),('LGC',7),('BIG',8),
               ('GL',9),('EF',10),('LVG',11),('TYL',12),('NRG',13),('B8',14),('WC',15),('M80',16)) as x(tag, seed)
    on true
  join public.teams tm on tm.tag = x.tag
on conflict do nothing;

-- Stage 2 — 16 команд (демо-состав)
insert into public.stage_teams (stage_id, team_id, seed)
select s.id, tm.id, x.seed
  from public.stages s
  join public.tournaments t on t.id = s.tournament_id and t.slug = 'winter-clash-2026' and s.ord = 2
  join (values ('FUR',1),('FLC',2),('AST',3),('TL',4),('3DM',5),('PAIN',6),('VP',7),('HER',8),
               ('COL',9),('MIBR',10),('LGC',11),('BIG',12),('GL',13),('EF',14),('NRG',15),('B8',16)) as x(tag, seed)
    on true
  join public.teams tm on tm.tag = x.tag
on conflict do nothing;

-- Stage 3 — 16 команд (демо-состав)
insert into public.stage_teams (stage_id, team_id, seed)
select s.id, tm.id, x.seed
  from public.stages s
  join public.tournaments t on t.id = s.tournament_id and t.slug = 'winter-clash-2026' and s.ord = 3
  join (values ('VIT',1),('MOUZ',2),('TS',3),('NAVI',4),('FAZE',5),('G2',6),('MGLZ',7),('AUR',8),
               ('FUR',9),('FLC',10),('AST',11),('TL',12),('3DM',13),('PAIN',14),('VP',15),('HER',16)) as x(tag, seed)
    on true
  join public.teams tm on tm.tag = x.tag
on conflict do nothing;

-- Playoffs — пары четвертьфиналов (демо)
update public.playoff_matches m
   set team_a = ta.id, team_b = tb.id
  from public.stages s
  join public.tournaments t on t.id = s.tournament_id and t.slug = 'winter-clash-2026',
       (values (1,'VIT','FUR'),(2,'MGLZ','G2'),(3,'TS','FAZE'),(4,'NAVI','MOUZ')) as x(slot, a, b),
       public.teams ta, public.teams tb
 where m.stage_id = s.id and s.ord = 4 and m.round = 1 and m.slot = x.slot
   and ta.tag = x.a and tb.tag = x.b;

-- Бонусные вопросы
with t as (select id, starts_at from public.tournaments where slug = 'winter-clash-2026'),
q as (
  insert into public.bonus_questions (tournament_id, ord, prompt, points, lock_at)
  select t.id, x.ord, x.prompt, x.points, t.starts_at
    from t, (values (1, 'MVP турнира', 5),
                    (2, 'Карта с наибольшим числом раундов', 3),
                    (3, 'Будут ли овертаймы в Гранд-финале?', 2),
                    (4, 'Команда с лучшим K/D на турнире', 4)) as x(ord, prompt, points)
   where not exists (select 1 from public.bonus_questions bq where bq.tournament_id = t.id)
  returning id, ord
)
insert into public.bonus_options (question_id, label, ord)
select q.id, o.label, o.ord
  from q
  join (values
    (1, 'ZywOo', 1), (1, 'donk', 2), (1, 'm0NESY', 3), (1, 'sh1ro', 4), (1, 'ropz', 5), (1, 'Другой игрок', 6),
    (2, 'Mirage', 1), (2, 'Inferno', 2), (2, 'Nuke', 3), (2, 'Ancient', 4), (2, 'Anubis', 5), (2, 'Dust2', 6), (2, 'Train', 7),
    (3, 'Да', 1), (3, 'Нет', 2),
    (4, 'Vitality', 1), (4, 'Team Spirit', 2), (4, 'MOUZ', 3), (4, 'The MongolZ', 4), (4, 'Другая команда', 5)
  ) as o(qord, label, ord) on o.qord = q.ord;
