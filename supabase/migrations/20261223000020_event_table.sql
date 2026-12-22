-- =====================================================================
-- 0020 — турнирная таблица со структурой HLTV
--   * swiss_matches.rounds_a / rounds_b: раунды за всю серию (колонки РВ / РП / +/− сводной таблицы)
--   * tournaments.third_place: у турнира есть матч за 3-е место; участники — проигравшие полуфиналов,
--     поэтому хранится только счёт серии
--   * teams.world_rank: место в мировом рейтинге HLTV; по нему стоят команды с равным результатом
-- На прогнозы, очки и призы не влияет: матч за 3-е место не входит в playoff_matches.
-- Повторный запуск безопасен.
-- =====================================================================

alter table public.swiss_matches
  add column if not exists rounds_a smallint check (rounds_a between 0 and 999),
  add column if not exists rounds_b smallint check (rounds_b between 0 and 999);

alter table public.tournaments
  add column if not exists third_place boolean not null default false,
  add column if not exists third_score_a smallint check (third_score_a between 0 and 9),
  add column if not exists third_score_b smallint check (third_score_b between 0 and 9);

alter table public.teams
  add column if not exists world_rank smallint check (world_rank between 1 and 999);

-- места участников PGL Bucharest 2027 со страницы события на HLTV, 23 декабря 2026.
-- Только для пустых значений: повторный запуск не перепишет то, что обновили в админке.
update public.teams t set world_rank = x.rank
  from (values ('FUR', 1), ('MOUZ', 2), ('VIT', 3), ('TS', 4), ('FUT', 6), ('G2', 7), ('AUR', 9), ('BB', 10),
               ('FLC', 11), ('NEM', 14), ('LGC', 15), ('AST', 17), ('B8', 21), ('MIBR', 23), ('BBL', 39), ('BCA', 54)) as x(tag, rank)
 where t.tag = x.tag and t.world_rank is null;

-- PGL Bucharest 2027: матч за 3-е место есть в формате события (hltv.org/events/8293)
update public.tournaments set third_place = true where slug = 'pgl-bucharest-2027';

notify pgrst, 'reload schema';
