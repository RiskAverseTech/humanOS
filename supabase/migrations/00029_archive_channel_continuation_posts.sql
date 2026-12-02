create table if not exists public.archive_channel_posts (
  id uuid primary key default gen_random_uuid(),
  archive_channel_id uuid not null references public.archive_channels(id) on delete cascade,
  author_id uuid references auth.users(id) on delete set null,
  author_name text not null default 'Unknown',
  content text not null default '',
  link_url text,
  image_url text,
  created_at timestamptz not null default now(),
  constraint archive_channel_posts_non_empty check (
    coalesce(length(trim(content)), 0) > 0
    or link_url is not null
    or image_url is not null
  )
);

create index if not exists archive_channel_posts_channel_created_idx
  on public.archive_channel_posts (archive_channel_id, created_at asc);

alter table public.archive_channel_posts enable row level security;

drop policy if exists "archive_channel_posts_admin_all" on public.archive_channel_posts;
create policy "archive_channel_posts_admin_all"
  on public.archive_channel_posts
  for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());
