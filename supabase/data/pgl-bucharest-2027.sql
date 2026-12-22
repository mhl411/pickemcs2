-- =====================================================================
-- PGL Bucharest 2027 — ближайший Tier-1 турнир по CS2
-- 17–24 января 2027, студия PGL, Бухарест · $1 000 000 · 16 команд
-- Формат: Swiss-стадия (Bo3, 3 победы — проход, 3 поражения — вылет) → плей-офф на 8 (Bo3, финал Bo5)
-- Состав: топ-14 VRS от 5 октября 2026 + BBL и Betclic Apogee из европейской квалификации
-- Запускать ПОСЛЕ миграции 20261212000019_swiss_playoffs.sql. Повторный запуск безопасен.
-- =====================================================================

-- новые команды (остальные уже есть в базе)
insert into public.teams (name, tag, region, color) values
  ('FUT Esports',    'FUT', 'EU',  '#E11D48'),
  ('BetBoom Team',   'BB',  'CIS', '#FB3B57'),
  ('Nemiga',         'NEM', 'CIS', '#DC2626'),
  ('BBL Esports',    'BBL', 'EU',  '#7C3AED'),
  ('Betclic Apogee', 'BCA', 'EU',  '#E30613')
on conflict do nothing;

do $$
declare
  v_t      uuid;
  v_swiss  uuid;
  v_season uuid;
  v_n      integer;
begin
  if exists (select 1 from public.tournaments where slug = 'pgl-bucharest-2027') then
    raise notice 'PGL Bucharest 2027 уже есть — пропускаю';
    return;
  end if;

  -- сезон: активный, а если сезонов ещё нет — создаём зимний сезон 2027 (призовой фонд задаётся в админке)
  select s.id into v_season from public.seasons s
   order by (s.status = 'active') desc, s.starts_at desc nulls last limit 1;
  if v_season is null then
    insert into public.seasons (name, starts_at, ends_at, status)
    values ('Сезон 1 · Зима 2027', '2027-01-01 00:00+00', '2027-04-30 23:59+00', 'active')
    returning id into v_season;
  end if;

  -- триггер создаёт Swiss Stage (16 команд, корзины 3-0 ×2 / 3-1·3-2 ×6 / 0-3 ×2) и пустую сетку плей-офф на 8
  insert into public.tournaments (season_id, slug, name, location, status, starts_at, ends_at, base_prize_cents, format, playoff_size, third_place)
  values (v_season, 'pgl-bucharest-2027', 'PGL Bucharest 2027', 'Bucharest · LAN', 'upcoming',
          '2027-01-17 08:00+00', '2027-01-24 18:00+00', 0, 'swiss_playoffs', 8, true)
  returning id into v_t;

  select st.id into v_swiss from public.stages st where st.tournament_id = v_t and st.kind = 'swiss';

  -- приём прогнозов на плей-офф закроется к старту сетки (откроете после итогов Swiss)
  update public.stages set lock_at = '2027-01-21 08:00+00' where tournament_id = v_t and kind = 'playoffs';

  -- посев по VRS (5 октября 2026), квалификанты — 15 и 16
  insert into public.stage_teams (stage_id, team_id, seed)
  select v_swiss, tm.id, x.seed
    from (values ('TS', 1), ('LGC', 2), ('VIT', 3), ('MOUZ', 4), ('G2', 5), ('FLC', 6), ('FUR', 7), ('FUT', 8),
                 ('AUR', 9), ('AST', 10), ('BB', 11), ('MIBR', 12), ('B8', 13), ('NEM', 14), ('BBL', 15), ('BCA', 16)) as x(tag, seed)
    join public.teams tm on tm.tag = x.tag;

  get diagnostics v_n = row_count;
  if v_n <> 16 then
    raise exception 'Найдено % команд из 16 — проверьте теги', v_n;
  end if;

  -- состав готов — открываем приём прогнозов на Swiss (до 17.01.2027 08:00 UTC)
  update public.stages set status = 'open' where id = v_swiss;
  raise notice 'PGL Bucharest 2027 создан, прогнозы на Swiss открыты';
end
$$;
