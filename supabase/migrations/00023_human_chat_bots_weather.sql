alter table public.human_chat_channels
  add column if not exists weather_bot_enabled boolean not null default false,
  add column if not exists weather_zip text;

alter table public.human_chat_messages
  alter column author_id drop not null;

alter table public.human_chat_messages
  add column if not exists bot_name text;
