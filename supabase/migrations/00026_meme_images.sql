create table if not exists public.meme_images (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  storage_path text not null,
  note text,
  mime_type text,
  original_filename text,
  created_at timestamptz not null default now()
);

create index if not exists meme_images_created_at_idx
  on public.meme_images(created_at desc);

create index if not exists meme_images_owner_id_idx
  on public.meme_images(owner_id);

alter table public.meme_images enable row level security;

drop policy if exists "meme_images_select_authenticated" on public.meme_images;
create policy "meme_images_select_authenticated"
  on public.meme_images
  for select
  to authenticated
  using (true);

drop policy if exists "meme_images_insert_own" on public.meme_images;
create policy "meme_images_insert_own"
  on public.meme_images
  for insert
  to authenticated
  with check (auth.uid() = owner_id);

drop policy if exists "meme_images_delete_own" on public.meme_images;
create policy "meme_images_delete_own"
  on public.meme_images
  for delete
  to authenticated
  using (auth.uid() = owner_id);
