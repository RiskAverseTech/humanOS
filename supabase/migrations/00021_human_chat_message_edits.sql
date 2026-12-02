alter table public.human_chat_messages
  add column if not exists edited_at timestamptz;

create index if not exists human_chat_messages_edited_at_idx
  on public.human_chat_messages (edited_at desc)
  where edited_at is not null;
