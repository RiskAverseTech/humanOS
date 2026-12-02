-- Inspect the complete membership set without recursive channel/member RLS.
-- This helper is not exposed through the public Data API and checks the caller.
grant usage on schema private to authenticated;
create or replace function private.can_access_human_channel(channel uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (
    select 1 from public.human_chat_channels c where c.id = channel and (
      public.is_admin() or c.owner_id = auth.uid()
      or not exists (select 1 from public.human_chat_channel_members m where m.channel_id = c.id)
      or exists (select 1 from public.human_chat_channel_members m where m.channel_id = c.id and m.user_id = auth.uid())
    )
  );
$$;
revoke all on function private.can_access_human_channel(uuid) from public, anon;
grant execute on function private.can_access_human_channel(uuid) to authenticated;

drop policy if exists human_chat_channels_select_visible on public.human_chat_channels;
create policy human_chat_channels_select_visible on public.human_chat_channels
  for select to authenticated using (private.can_access_human_channel(id));

-- Other policies from 00028 now safely traverse the channel SELECT policy.
-- Membership rows stay private to the member, channel owner, and administrator.

-- Qualify the object name: a joined channel also has a `name` column.
drop policy if exists chat_uploads_select_visible on storage.objects;
create policy chat_uploads_select_visible on storage.objects
  for select to authenticated using (
    bucket_id = 'chat-uploads' and auth.uid() is not null and (
      public.is_admin() or (storage.foldername(name))[1] = auth.uid()::text
      or exists (
        select 1 from public.human_chat_messages m
        where m.image_storage_path = storage.objects.name
          and private.can_access_human_channel(m.channel_id)
      )
      or exists (
        select 1 from public.chat_messages m
        join public.chat_threads t on t.id = m.thread_id
        where m.image_storage_path = storage.objects.name
          and (t.owner_id = auth.uid() or t.is_shared = true)
      )
    )
  );

-- Own-profile RLS alone does not prevent changing one's own authorization role.
create or replace function private.protect_profile_identity()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if current_user in ('anon', 'authenticated') and (
    new.user_id is distinct from old.user_id or new.id is distinct from old.id
    or (new.role is distinct from old.role and not public.is_admin())
  ) then
    raise exception 'Profile identity and role are managed by administrators' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.protect_profile_identity() from public, anon, authenticated;
-- Release 0.1.2 ships the same guard as migration 00035, so it may already exist.
drop trigger if exists protect_profile_identity on public.profiles;
create trigger protect_profile_identity before update on public.profiles
  for each row execute function private.protect_profile_identity();
