alter table public.human_chat_channels
  add column if not exists time_bot_enabled boolean not null default false,
  add column if not exists time_bot_favorites text[] not null default '{}',
  add column if not exists time_bot_stopwatch_started_at timestamptz;
