-- =====================================================================
-- CS2 Pick'Em Club — 0007: лидерборд с точностью пиков и призовыми; ранг «Major Legend»
-- =====================================================================

update public.tenure_tiers set title = 'Major Legend' where tier = 'legend' and title = 'Legend';

drop function if exists public.season_leaderboard(uuid, integer);

create function public.season_leaderboard(p_season_id uuid, p_limit integer default 100)
returns table (
  rank         bigint,
  user_id      uuid,
  username     text,
  avatar_url   text,
  tier         public.tenure_tier,
  gold_frame   boolean,
  points       numeric,
  tournaments  bigint,
  perfect      bigint,
  accuracy_pct numeric,
  prize_cents  bigint
)
language sql stable security definer set search_path = ''
as $$
  with agg as (
    select es.user_id,
           sum(es.season_points)                             as points,
           count(*)                                          as tournaments,
           count(*) filter (where es.effective_mistakes = 0) as perfect,
           sum(es.correct_slots)                             as correct,
           sum(es.total_slots)                               as total,
           sum(es.prize_cents)                               as won,
           min(es.settled_at)                                as first_at
      from public.entry_scores es
      join public.profiles p on p.id = es.user_id and not p.is_banned
     where es.season_id = p_season_id and es.is_club
     group by es.user_id
  )
  select row_number() over (order by a.points desc, a.correct desc, a.first_at asc, a.user_id) as rank,
         a.user_id, p.username, p.avatar_url,
         public.effective_tier(a.user_id) as tier,
         coalesce((select t.gold_frame from public.tenure_tiers t where t.tier = public.effective_tier(a.user_id)), false),
         a.points, a.tournaments, a.perfect,
         round(100.0 * a.correct / nullif(a.total, 0), 1) as accuracy_pct,
         (a.won + coalesce((select sum(l.amount_cents) from public.ledger l
                             where l.user_id = a.user_id and l.season_id = p_season_id and l.kind = 'prize_season'), 0))::bigint as prize_cents
    from agg a
    join public.profiles p on p.id = a.user_id
   order by rank
   limit least(greatest(coalesce(p_limit, 100), 1), 500)
$$;

revoke all on function public.season_leaderboard(uuid, integer) from public;
grant execute on function public.season_leaderboard(uuid, integer) to anon, authenticated;
