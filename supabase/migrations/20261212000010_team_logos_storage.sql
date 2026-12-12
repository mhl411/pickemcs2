-- =====================================================================
-- Эмблемы команд: публичный бакет Storage «team-logos».
-- Читать может любой (картинки на сайте), загружать/менять/удалять — только админ.
-- В teams.logo_url сохраняется публичный URL загруженного файла.
-- Блок пропускается, если схема storage отсутствует (локальные тесты без Supabase Storage).
-- =====================================================================
do $mig$
begin
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then
    raise notice 'storage schema not found — skip team-logos bucket';
    return;
  end if;

  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('team-logos', 'team-logos', true, 524288, array['image/svg+xml', 'image/png', 'image/webp', 'image/avif', 'image/jpeg'])
  on conflict (id) do update
    set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

  execute 'drop policy if exists "team_logos_public_read" on storage.objects';
  execute 'drop policy if exists "team_logos_admin_insert" on storage.objects';
  execute 'drop policy if exists "team_logos_admin_update" on storage.objects';
  execute 'drop policy if exists "team_logos_admin_delete" on storage.objects';

  execute $p$create policy "team_logos_public_read" on storage.objects
           for select using (bucket_id = 'team-logos')$p$;
  execute $p$create policy "team_logos_admin_insert" on storage.objects
           for insert to authenticated with check (bucket_id = 'team-logos' and public.is_admin())$p$;
  execute $p$create policy "team_logos_admin_update" on storage.objects
           for update to authenticated using (bucket_id = 'team-logos' and public.is_admin())$p$;
  execute $p$create policy "team_logos_admin_delete" on storage.objects
           for delete to authenticated using (bucket_id = 'team-logos' and public.is_admin())$p$;
end
$mig$;

-- в logo_url допускаются только https-ссылки, относительные пути сборки и встроенные data:image
alter table public.teams drop constraint if exists teams_logo_url_check;
alter table public.teams add constraint teams_logo_url_check
  check (logo_url is null or logo_url ~ '^(https://|/|\./|data:image/(png|webp|svg\+xml|jpeg|avif);base64,)' and char_length(logo_url) <= 300000);
