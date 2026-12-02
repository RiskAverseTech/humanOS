alter table if exists public.chat_threads
  add column if not exists archived_at timestamptz;

create index if not exists chat_threads_archived_at_idx
  on public.chat_threads (archived_at);
