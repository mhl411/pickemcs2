-- =====================================================================
-- 0020 — турнирная таблица со структурой HLTV
--   * swiss_matches.rounds_a / rounds_b: раунды за всю серию (колонки РВ / РП / +/− сводной таблицы)
--   * tournaments.third_place: у турнира есть матч за 3-е место; участники — проигравшие полуфиналов,
--     поэтому хранится только счёт серии
--   * teams.world_rank: место в мировом рейтинге; по нему стоят команды с равным результатом (значения — миграция 0021)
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

-- PGL Bucharest 2027: матч за 3-е место есть в формате события (hltv.org/events/8293)
update public.tournaments set third_place = true where slug = 'pgl-bucharest-2027';

notify pgrst, 'reload schema';
