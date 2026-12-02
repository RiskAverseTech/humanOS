alter table public.human_chat_channels
  add column if not exists time_bot_controls_visible boolean not null default true;
