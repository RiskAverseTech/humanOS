create table if not exists public.human_chat_channel_members (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid not null references public.human_chat_channels(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (channel_id, user_id)
);

create index if not exists human_chat_channel_members_channel_id_idx
  on public.human_chat_channel_members(channel_id);

create index if not exists human_chat_channel_members_user_id_idx
  on public.human_chat_channel_members(user_id);

alter table public.human_chat_channel_members enable row level security;

-- App server actions use the service role for writes/reads; authenticated users do not need direct table access.
drop policy if exists "human_chat_channel_members_no_access" on public.human_chat_channel_members;
create policy "human_chat_channel_members_no_access"
  on public.human_chat_channel_members
  for all
  to authenticated
  using (false)
  with check (false);
