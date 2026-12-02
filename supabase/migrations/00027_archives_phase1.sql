create table if not exists public.archive_sources (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  source_name text not null,
  source_external_id text,
  imported_by uuid not null references auth.users(id) on delete restrict,
  imported_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb
);

create index if not exists archive_sources_provider_idx
  on public.archive_sources(provider);

create index if not exists archive_sources_imported_at_idx
  on public.archive_sources(imported_at desc);

create table if not exists public.archive_spaces (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.archive_sources(id) on delete cascade,
  name text not null,
  external_id text,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  unique (source_id, external_id)
);

create index if not exists archive_spaces_source_id_idx
  on public.archive_spaces(source_id);

create table if not exists public.archive_channels (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.archive_sources(id) on delete cascade,
  space_id uuid references public.archive_spaces(id) on delete set null,
  name text not null,
  external_id text,
  topic text,
  position integer not null default 0,
  message_count integer not null default 0,
  created_at timestamptz not null default now(),
  unique (source_id, external_id)
);

create index if not exists archive_channels_source_id_idx
  on public.archive_channels(source_id);

create index if not exists archive_channels_space_id_idx
  on public.archive_channels(space_id);

create table if not exists public.archive_messages (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.archive_sources(id) on delete cascade,
  channel_id uuid not null references public.archive_channels(id) on delete cascade,
  external_id text not null,
  author_external_id text,
  author_name text not null default 'Unknown',
  author_avatar_url text,
  content text not null default '',
  message_created_at timestamptz not null,
  raw_payload jsonb not null default '{}'::jsonb,
  imported_at timestamptz not null default now(),
  unique (channel_id, external_id)
);

create index if not exists archive_messages_channel_id_message_created_at_idx
  on public.archive_messages(channel_id, message_created_at desc);

create index if not exists archive_messages_source_id_idx
  on public.archive_messages(source_id);

create table if not exists public.archive_attachments (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.archive_sources(id) on delete cascade,
  channel_id uuid not null references public.archive_channels(id) on delete cascade,
  message_id uuid not null references public.archive_messages(id) on delete cascade,
  external_id text,
  kind text not null default 'file',
  file_name text,
  mime_type text,
  file_size_bytes bigint,
  remote_url text,
  storage_path text,
  created_at timestamptz not null default now()
);

create index if not exists archive_attachments_message_id_idx
  on public.archive_attachments(message_id);

create index if not exists archive_attachments_channel_id_idx
  on public.archive_attachments(channel_id);

create table if not exists public.archive_import_jobs (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  source_name text not null,
  status text not null default 'queued',
  dry_run boolean not null default true,
  idempotency_key text,
  input_filename text,
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  summary jsonb not null default '{}'::jsonb,
  error_text text,
  source_id uuid references public.archive_sources(id) on delete set null,
  unique (idempotency_key)
);

create index if not exists archive_import_jobs_created_at_idx
  on public.archive_import_jobs(created_at desc);

create index if not exists archive_import_jobs_created_by_idx
  on public.archive_import_jobs(created_by);

insert into storage.buckets (id, name, public, file_size_limit)
values ('archive-media', 'archive-media', false, 104857600)
on conflict (id) do nothing;

alter table public.archive_sources enable row level security;
alter table public.archive_spaces enable row level security;
alter table public.archive_channels enable row level security;
alter table public.archive_messages enable row level security;
alter table public.archive_attachments enable row level security;
alter table public.archive_import_jobs enable row level security;

drop policy if exists "archive_sources_admin_all" on public.archive_sources;
create policy "archive_sources_admin_all"
  on public.archive_sources
  for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "archive_spaces_admin_all" on public.archive_spaces;
create policy "archive_spaces_admin_all"
  on public.archive_spaces
  for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "archive_channels_admin_all" on public.archive_channels;
create policy "archive_channels_admin_all"
  on public.archive_channels
  for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "archive_messages_admin_all" on public.archive_messages;
create policy "archive_messages_admin_all"
  on public.archive_messages
  for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "archive_attachments_admin_all" on public.archive_attachments;
create policy "archive_attachments_admin_all"
  on public.archive_attachments
  for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "archive_import_jobs_admin_all" on public.archive_import_jobs;
create policy "archive_import_jobs_admin_all"
  on public.archive_import_jobs
  for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "archive_media_admin_select" on storage.objects;
create policy "archive_media_admin_select"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'archive-media'
    and public.is_admin()
  );

drop policy if exists "archive_media_admin_insert" on storage.objects;
create policy "archive_media_admin_insert"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'archive-media'
    and public.is_admin()
  );

drop policy if exists "archive_media_admin_update" on storage.objects;
create policy "archive_media_admin_update"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'archive-media'
    and public.is_admin()
  )
  with check (
    bucket_id = 'archive-media'
    and public.is_admin()
  );

drop policy if exists "archive_media_admin_delete" on storage.objects;
create policy "archive_media_admin_delete"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'archive-media'
    and public.is_admin()
  );
