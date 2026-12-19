-- =====================================================================
-- CS2 Pick'Em Club — 0019: формат «Swiss + Playoffs» (PGL, IEM, BLAST Open):
--   одна швейцарка на 16 команд (корзины 3-0 / 3-1·3-2 / 0-3) → плей-офф на 4/8/16
-- Новое значение enum используется только в рантайме триггера (сравнение через ::text),
-- поэтому миграция проходит одним запуском в SQL Editor.
-- =====================================================================

alter type public.tournament_format add value if not exists 'swiss_playoffs';

create or replace function public._tournament_bootstrap()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_ord    smallint := 0;
  v_stage  uuid;
  v_rounds integer := case new.playoff_size when 4 then 2 when 8 then 3 else 4 end;
  r        integer;
  k        integer;
begin
  if new.format::text = 'major' then
    insert into public.stages (tournament_id, ord, kind, variant, name, lock_at) values
      (new.id, 1, 'swiss', 'swiss', 'Stage 1', new.starts_at),
      (new.id, 2, 'swiss', 'swiss', 'Stage 2', new.starts_at + interval '3 days'),
      (new.id, 3, 'swiss', 'swiss', 'Stage 3', new.starts_at + interval '6 days');
    v_ord := 3;
  elsif new.format::text = 'swiss_playoffs' then
    insert into public.stages (tournament_id, ord, kind, variant, name, lock_at)
    values (new.id, 1, 'swiss', 'swiss', 'Swiss Stage', new.starts_at);
    v_ord := 1;
  elsif new.format::text = 'groups_playoffs' then
    insert into public.stages (tournament_id, ord, kind, variant, name, lock_at, slots_30, slots_adv, slots_03)
    values (new.id, 1, 'swiss', 'groups', 'Group Stage', new.starts_at, 0, new.playoff_size, 0);
    v_ord := 1;
  end if;

  insert into public.stages (tournament_id, ord, kind, name, lock_at)
  values (new.id, v_ord + 1, 'playoffs', 'Playoffs', new.starts_at + make_interval(days => v_ord * 3))
  returning id into v_stage;

  for r in 1..v_rounds loop
    for k in 1..(new.playoff_size >> r) loop
      insert into public.playoff_matches (stage_id, round, slot) values (v_stage, r, k);
    end loop;
  end loop;

  -- новый открытый турнир забирает накопленный банк переноса (если прошлые турниры остались без победителей)
  if not new.is_vip then
    update public.tournaments t
       set carryover_in_cents = t.carryover_in_cents + b.bank
      from (select cs.carryover_bank_cents as bank from public.club_settings cs where cs.id = 1 for update) b
     where t.id = new.id and b.bank > 0;
    update public.club_settings cs set carryover_bank_cents = 0 where cs.id = 1 and cs.carryover_bank_cents > 0;
  end if;
  return new;
end
$$;
