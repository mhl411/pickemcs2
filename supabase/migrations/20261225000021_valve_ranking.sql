-- =====================================================================
-- 0021 — рейтинг и составы команд из открытых данных Valve, обновляются сами
--   Источник: github.com/ValveSoftware/counter-strike_regional_standings, папка live (ключ не нужен).
--   Valve публикует новый файл примерно раз в месяц; база проверяет его каждые 6 часов через pg_net + pg_cron.
--   * vrs_standings: последний загруженный рейтинг целиком (место, очки, название, состав)
--   * vrs_sync: на каком шаге загрузка, когда проверяли, последняя ошибка
--   * teams.world_rank — теперь место в рейтинге Valve; teams.roster — состав; teams.rank_date — дата рейтинга
--   * teams.vrs_name — название команды в рейтинге Valve, если оно не совпадает с нашим
-- Прежние места (внесённые вручную) заменяются. На прогнозы, очки и призы ничего здесь не влияет.
-- При любой ошибке загрузки остаются прошлые данные. Повторный запуск безопасен.
-- =====================================================================

alter table public.teams
  add column if not exists vrs_name  text check (char_length(vrs_name) between 1 and 60),
  add column if not exists roster    text[],
  add column if not exists rank_date date;

create table if not exists public.vrs_standings (
  rank   smallint primary key check (rank between 1 and 999),
  points integer not null,
  name   text not null,
  norm   text not null,
  roster text[] not null default '{}'
);
create index if not exists vrs_standings_norm_idx on public.vrs_standings (norm, rank);

create table if not exists public.vrs_sync (
  id           smallint primary key default 1 check (id = 1),
  phase        text not null default 'idle' check (phase in ('idle', 'list', 'file')),
  file         text,          -- последний загруженный файл; null — пока только снимок из миграции
  file_date    date,
  pending_file text,
  list_year    smallint,
  request_id   bigint,
  requested_at timestamptz,
  next_at      timestamptz not null default now(),
  checked_at   timestamptz,
  updated_at   timestamptz,
  error        text
);
insert into public.vrs_sync (id) values (1) on conflict do nothing;

-- служебные таблицы: снаружи не видны, админка читает их через admin_vrs_sync
alter table public.vrs_standings enable row level security;
alter table public.vrs_sync enable row level security;
revoke all on public.vrs_standings, public.vrs_sync from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Сопоставление названий: «Team Spirit» = «Spirit», «BetBoom Team» = «BETBOOM»
-- ---------------------------------------------------------------------
create or replace function public._team_norm(p text)
returns text language sql immutable set search_path = ''
as $$
  select regexp_replace(
           regexp_replace(lower(coalesce(p, '')), '(^|\s)(team|esports?|e-sports|gaming|clan|club)(?=\s|$)', ' ', 'g'),
           '[^[:alnum:]]+', '', 'g')
$$;

-- у одной организации в рейтинге бывает несколько составов — берём тот, что выше
create or replace function public._vrs_find(p_name text, p_vrs_name text)
returns setof public.vrs_standings language sql stable security definer set search_path = ''
as $$
  select s.* from public.vrs_standings s
   where case when nullif(btrim(p_vrs_name), '') is not null
              then lower(s.name) = lower(btrim(p_vrs_name))
              else s.norm <> '' and s.norm = public._team_norm(p_name) end
   order by s.rank
   limit 1
$$;

-- новая команда или новое название — место и состав подставляются сразу
create or replace function public._team_vrs()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  new.vrs_name := nullif(btrim(new.vrs_name), '');
  select f.rank, f.roster into new.world_rank, new.roster from public._vrs_find(new.name, new.vrs_name) f;
  new.rank_date := case when new.world_rank is null then null else (select s.file_date from public.vrs_sync s where s.id = 1) end;
  return new;
end
$$;
drop trigger if exists team_vrs on public.teams;
create trigger team_vrs before insert or update of name, vrs_name, world_rank on public.teams
  for each row execute function public._team_vrs();

-- ---------------------------------------------------------------------
-- Разбор файла рейтинга: строки вида «| 1 | 1959 | MOUZ | PR, Spinx, … | [details](…) |»
-- ---------------------------------------------------------------------
create or replace function public._vrs_apply(p_md text, p_date date)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  v_rows integer;
  v_n    integer;
begin
  delete from public.vrs_standings where rank > 0;
  insert into public.vrs_standings (rank, points, name, norm, roster)
  select c[2]::smallint, c[3]::integer, left(btrim(c[4]), 60), public._team_norm(left(btrim(c[4]), 60)),
         array(select left(btrim(p), 32) from unnest(string_to_array(c[5], ',')) with ordinality as x(p, i) where btrim(p) <> '' order by i limit 7)
    from (select string_to_array(l, '|') as c from regexp_split_to_table(p_md, '\r?\n') l where l ~ '^\|\s*\d{1,3}\s*\|\s*\d{1,5}\s*\|') t
   where array_length(c, 1) = 7 and btrim(c[4]) <> ''
  on conflict (rank) do nothing;
  get diagnostics v_rows = row_count;
  -- файл поменял вид или пришёл обрезанным: ошибка откатит и удаление, прошлые данные останутся
  if v_rows < 50 or not exists (select 1 from public.vrs_standings s where s.rank = 1) then
    raise exception 'BAD_FORMAT: rows=%', v_rows;
  end if;

  update public.vrs_sync set file_date = p_date where id = 1;
  -- set name = name запускает триггер team_vrs: правило сопоставления одно на все случаи
  update public.teams t set name = t.name where t.id is not null;
  select count(*) into v_n from public.teams t where t.world_rank is not null;
  return v_n;
end
$$;

-- ---------------------------------------------------------------------
-- Загрузка. pg_net отвечает не сразу, поэтому шаги: список файлов → файл → готово
-- ---------------------------------------------------------------------
create or replace function public._vrs_get(p_url text)
returns bigint language plpgsql security definer set search_path = ''
as $$
declare v_id bigint;
begin
  execute 'select net.http_get(url := $1, headers := $2, timeout_milliseconds := 15000)' into v_id
    using p_url, jsonb_build_object('User-Agent', 'standings-sync', 'Accept', '*/*');
  return v_id;
end
$$;

create or replace function public.vrs_tick()
returns text language plpgsql security definer set search_path = ''
as $$
declare
  c_list constant text := 'https://api.github.com/repos/ValveSoftware/counter-strike_regional_standings/contents/live/';
  c_file constant text := 'https://raw.githubusercontent.com/ValveSoftware/counter-strike_regional_standings/main/live/';
  s      public.vrs_sync%rowtype;
  v_year integer := extract(year from now() at time zone 'utc');
  v_code integer;
  v_body text;
  v_err  text;
  v_n    integer;
  v_file text;
  v_date date;
begin
  select * into s from public.vrs_sync x where x.id = 1 for update skip locked;
  if not found then return 'busy'; end if;
  if s.phase = 'idle' and now() < s.next_at then return 'idle'; end if;

  begin
    if to_regnamespace('net') is null then raise exception 'NO_PG_NET'; end if;

    if s.phase = 'idle' then
      update public.vrs_sync set phase = 'list', list_year = v_year, request_id = public._vrs_get(c_list || v_year), requested_at = now() where id = 1;
      return 'list';
    end if;

    execute 'select r.status_code, r.content, r.error_msg from net._http_response r where r.id = $1' into v_code, v_body, v_err using s.request_id;
    get diagnostics v_n = row_count;
    if v_n = 0 then
      if now() < s.requested_at + interval '10 minutes' then return 'wait'; end if;
      raise exception 'NO_RESPONSE';
    end if;
    if v_code is null then raise exception 'NETWORK: %', coalesce(v_err, 'timeout'); end if;
    -- в начале января папки нового года ещё нет — смотрим прошлогоднюю
    if s.phase = 'list' and v_code = 404 and s.list_year = v_year then
      update public.vrs_sync set list_year = v_year - 1, request_id = public._vrs_get(c_list || (v_year - 1)), requested_at = now() where id = 1;
      return 'list';
    end if;
    if v_code <> 200 then raise exception 'HTTP_%', v_code; end if;

    if s.phase = 'list' then
      select e ->> 'name' into v_file from jsonb_array_elements(v_body::jsonb) e
       where e ->> 'name' ~ '^standings_global_\d{4}_\d{2}_\d{2}\.md$' order by 1 desc limit 1;
      if v_file is null then raise exception 'NO_FILE'; end if;
      v_date := to_date(substr(v_file, 18, 10), 'YYYY_MM_DD');
      if s.file = v_file or v_date < s.file_date then
        update public.vrs_sync set phase = 'idle', request_id = null, checked_at = now(), next_at = now() + interval '6 hours', error = null where id = 1;
        return 'fresh';
      end if;
      update public.vrs_sync set phase = 'file', pending_file = v_file, request_id = public._vrs_get(c_file || s.list_year || '/' || v_file), requested_at = now() where id = 1;
      return 'file';
    end if;

    v_date := to_date(substr(s.pending_file, 18, 10), 'YYYY_MM_DD');
    v_n := public._vrs_apply(v_body, v_date);
    update public.vrs_sync
       set phase = 'idle', request_id = null, file = s.pending_file, pending_file = null,
           checked_at = now(), updated_at = now(), next_at = now() + interval '6 hours', error = null
     where id = 1;
    perform public._audit('vrs_updated', 'teams', null, jsonb_build_object('file', s.pending_file, 'teams_ranked', v_n));
    return 'updated';
  exception when others then
    update public.vrs_sync set phase = 'idle', request_id = null, pending_file = null, error = left(sqlerrm, 200), next_at = now() + interval '1 hour' where id = 1;
    return 'error';
  end;
end
$$;

-- состояние для админки; p_start = true — проверить сейчас. Повторные вызовы двигают загрузку, не дожидаясь pg_cron
create or replace function public.admin_vrs_sync(p_start boolean default false)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  s      public.vrs_sync%rowtype;
  v_cron boolean := false;
begin
  perform public._require_admin();
  if p_start then update public.vrs_sync set next_at = now() where id = 1 and phase = 'idle'; end if;
  perform public.vrs_tick();
  select * into s from public.vrs_sync x where x.id = 1;
  if to_regnamespace('cron') is not null then
    execute 'select exists (select 1 from cron.job where jobname = $1)' into v_cron using 'pickem-vrs';
  end if;
  return jsonb_build_object(
    'phase', s.phase, 'file_date', s.file_date, 'checked_at', s.checked_at, 'updated_at', s.updated_at, 'error', s.error,
    'auto', v_cron and to_regnamespace('net') is not null,
    'missing', coalesce((select jsonb_agg(t.name order by t.name) from public.teams t where t.world_rank is null), '[]'::jsonb),
    'names', coalesce((select jsonb_agg(x.name order by x.name) from (select distinct v.name from public.vrs_standings v) x), '[]'::jsonb));
end
$$;

revoke all on function public._team_norm(text), public._vrs_find(text, text), public._team_vrs(), public._vrs_apply(text, date),
                       public._vrs_get(text), public.vrs_tick(), public.admin_vrs_sync(boolean) from public, anon, authenticated;
grant execute on function public.admin_vrs_sync(boolean) to authenticated;

-- ---------------------------------------------------------------------
-- Начальные данные: рейтинг Valve от 7 декабря 2026 (первые 60 мест и OG). Полный список база загрузит сама
-- ---------------------------------------------------------------------
update public.teams set vrs_name = 'Betclic' where tag = 'BCA' and vrs_name is null;

do $$
begin
  if exists (select 1 from public.vrs_sync s where s.id = 1 and s.file_date is null) then
    perform public._vrs_apply($vrs$
| 1 | 1959 | MOUZ | PR, Spinx, torzsi, xelex, xertioN | |
| 2 | 1938 | FURIA | FalleN, KSCERATO, molodoy, YEKINDAR, yuurih | |
| 3 | 1863 | Vitality | flameZ, jL, mezii, ropz, ZywOo | |
| 4 | 1846 | BETBOOM | Boombl4, d1Ledez, Magnojez, S1ren, zorte | |
| 5 | 1845 | Spirit | donk, magixx, sh1ro, tN1R, zont1x | |
| 6 | 1790 | Aurora | Jimpphat, kyxsan, Wicadia, woxic, XANTARES | |
| 7 | 1762 | Natus Vincere | Aleksib, b1t, iM, makazze, w0nderful | |
| 8 | 1740 | Falcons | karrigan, kyousuke, m0NESY, NiKo, TeSeS | |
| 9 | 1716 | The MongolZ | 910, bLitz, cobrazera, nin9, Techno | |
| 10 | 1678 | FUT | dem0n, dziugss, Krabeni, SunPayus, xfl0ud | |
| 11 | 1643 | G2 | HeavyGod, huNter-, MATYS, NertZ, r1nkle | |
| 12 | 1626 | Nemiga | KaiR0N-, khaN, robo, syph0, Xant3r | |
| 13 | 1600 | 1win | ArtFr0st, Ax1Le, BELCHONOKK, fame, nafany | |
| 14 | 1574 | Ninjas in Pyjamas | adamb, Krimbo, sjuush, stavn, xKacpersky | |
| 15 | 1567 | PARIVISION | FL1T, HObbit, Jame, xiELO, zweih | |
| 16 | 1557 | Legacy | arT, dumau, latto, n1ssim, try | |
| 17 | 1554 | Astralis | phzy, ryu, siuhy, Staehr | |
| 18 | 1541 | 100 Thieves | device, Gizmy, poiii, rain, sirah | |
| 19 | 1528 | Liquid | EliGE, Jorko, JT, malbsMd, NAF | |
| 20 | 1503 | BIG | blameF, faveN, gr1ks, JDC, tabseN | |
| 21 | 1488 | MIBR | insani, LNZ, nqz, tomaszin, venomzera | |
| 22 | 1478 | fnatic | cairne, fEAR, jackasmo, jambo, mazay | |
| 23 | 1453 | B8 | alex666, esenthial, kensizor, npl, s1zzi | |
| 24 | 1453 | HEROIC | Brollan, Chr1zN, MartinezSa, nilo, susp | |
| 25 | 1452 | FlyQuest | aliStair, INS, jks, nettik, Vexite | |
| 26 | 1450 | Eternal Fire | jottAAA, Kvem, MisteM, regali, soulfly | |
| 27 | 1438 | HOTU | dwushka, frontales, kade0, mizu, n0rb3r7 | |
| 28 | 1404 | M80 | JBa, Lake, s1n, slaxz-, Swisher | |
| 29 | 1401 | SINNERS | beastik, kisserek, MoDo, SHOCK, stressarN | |
| 30 | 1400 | Luminosity | afro, AZUWU, lux, Rainwaker, yxngstxr | |
| 31 | 1393 | FaZe | frozen, JBOEN, jcobbb, Neityu, Twistzz | |
| 32 | 1383 | magic | AW, lattykk, MaSvAl, sFade8, tenzy | |
| 33 | 1377 | Virtus.pro | AquaRS, b1st, mir, Patsi, tO0RO | |
| 34 | 1363 | DENDELE | doc, gafolo, koala, maxxkor, rdnzao | |
| 35 | 1357 | Sangal | adamS, bnox, Joey, puuha, R4DYX | |
| 36 | 1357 | Imperial | chelo, decenty, noway, saadzin, VINI | |
| 37 | 1338 | Envy | Graviti, Kursy, Lucky, Maka, misutaaa | |
| 38 | 1337 | JiJieHao | 0SAMAS, Bibu, CacaNito, m1N1, sinnopsyy | |
| 39 | 1328 | K27 | clax, kashl1d, qw1nk1, X5G7V, xeedo | |
| 40 | 1325 | GamerLegion | FL4MUS, hypex, REZ, shalfey, Tauson | |
| 41 | 1314 | Wildcard | Cxzi, fr3nd, HexT, nEMANHA, reck | |
| 42 | 1310 | BBL | IceBerg, leakz, MistR, NickyB, salazar | |
| 43 | 1308 | 9z | dgt, HUASOPEEK, luchov, max, meyern | |
| 44 | 1308 | Lynn Vision | C4LLM3SU3, EmiliaQAQ, Starry, Westmelon, z4KR | |
| 45 | 1279 | Inner Circle | cptkurtka023, Dawy, headtr1ck, onic, zeRRoFIX | |
| 46 | 1263 | Nemesis | mag1k3Y, r3salt, Sdaim, SELLTER, tex1y | |
| 47 | 1255 | Betclic | Brain47, Demho, ex1st, Prism, Qlocuu | |
| 48 | 1250 | BESTIA | buda, cass1n, drop, kauez, timo | |
| 49 | 1248 | Alliance | avid, bobeksde, eraa, twist, upE | |
| 50 | 1242 | SAW | ewjerkz, Jayy2s, krazy, MUTiRiS, story | |
| 51 | 1236 | PRIVATE | 1eeR, H4SAN4TOR, sh1nejezzz, sowalio, z1k4 | |
| 52 | 1232 | Nuclear TigeRES | ayuki, Djon8, flouzer, senka, tronic | |
| 53 | 1231 | BC.Game | asap, Magisk, mzinho, s1mple, Senzu | |
| 54 | 1229 | Iberian Soul | Ag1l, alex, dav1g, mopoz, sausol | |
| 55 | 1224 | Metizport | F1KU, forsyy, MaiL09, Plopski, stanislaw | |
| 56 | 1219 | NRG | Grim, hallzerk, Jeorge, nitr0, Sonic | |
| 57 | 1214 | Chinggis Warriors | cool4st, fury5k, ROUX, sk0R, tikuak | |
| 58 | 1212 | paiN | biguzera, Rkzinho, saffee, snow, Tatu | |
| 59 | 1205 | Nexus | fNk, HOLY, Nexius, s0und, shield | |
| 60 | 1204 | TYLOO | JamYoung, Jee, Mercury, Moseyuh, Zero | |
| 144 | 864 | OG | bodyy, Chucky, Ex3rcice, nut nut, spooke | |
$vrs$, date '2026-12-07');
  end if;
end
$$;

-- ---------------------------------------------------------------------
-- Расписание. Расширения в Supabase включаются прямо отсюда; если их нет, данные обновит кнопка в админке
-- ---------------------------------------------------------------------
do $$
begin
  begin
    create extension if not exists pg_net with schema extensions;
  exception when others then raise warning 'pg_net: %', sqlerrm;
  end;
  begin
    create extension if not exists pg_cron with schema pg_catalog;
  exception when others then raise warning 'pg_cron: %', sqlerrm;
  end;
  if to_regnamespace('cron') is not null then
    perform cron.schedule('pickem-vrs', '*/10 * * * *', 'select public.vrs_tick()');
    -- та же задача, что в 0012: закрывать приём прогнозов вовремя (имя совпадает, второй копии не будет)
    perform cron.schedule('pickem-lock-due-stages', '* * * * *', 'select public.lock_due_stages()');
  end if;
  perform public.vrs_tick();
end
$$;

notify pgrst, 'reload schema';
