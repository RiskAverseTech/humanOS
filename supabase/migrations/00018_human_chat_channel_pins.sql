alter table public.human_chat_channels
add column if not exists pinned_at timestamptz;

create index if not exists human_chat_channels_pinned_at_idx
on public.human_chat_channels (pinned_at desc);
