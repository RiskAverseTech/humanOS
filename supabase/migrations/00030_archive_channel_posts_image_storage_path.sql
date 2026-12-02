alter table if exists public.archive_channel_posts
  add column if not exists image_storage_path text;

create index if not exists archive_channel_posts_image_storage_path_idx
  on public.archive_channel_posts (image_storage_path)
  where image_storage_path is not null;
