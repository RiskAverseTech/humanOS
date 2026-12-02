alter table public.chat_messages
  add column if not exists image_storage_path text,
  add column if not exists image_mime_type text;

create index if not exists chat_messages_image_storage_path_idx
  on public.chat_messages (image_storage_path)
  where image_storage_path is not null;
