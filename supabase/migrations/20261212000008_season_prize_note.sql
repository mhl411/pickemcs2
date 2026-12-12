-- Описание призов сезонного фонда для брифинга вкладки «Сезонный рейтинг».
-- Только текст для отображения: суммы наград по-прежнему считает сервер (payout_table × фонд в settle_season).
alter table public.seasons
  add column if not exists prize_note text not null default ''
  check (char_length(prize_note) <= 280);

comment on column public.seasons.prize_note is 'Текст под разбивкой наград сезона; редактирует админ (RLS seasons: запись только у админа)';
