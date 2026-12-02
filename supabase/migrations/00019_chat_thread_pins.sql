alter table public.chat_threads
add column if not exists pinned_at timestamptz;

create index if not exists chat_threads_pinned_at_idx
on public.chat_threads (pinned_at desc);
