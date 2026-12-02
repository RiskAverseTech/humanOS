-- ============================================================================
-- HumanOS – Human Chat RLS hardening (non-destructive)
-- Migration 00028
-- Goal:
-- - Preserve existing behavior for current users/channels.
-- - Enforce channel allowlists at DB level when allowlist rows exist.
-- - Reduce direct table/storage exposure for authenticated users.
-- ============================================================================

-- Helpful for storage/object lookups by referenced image path.
create index if not exists human_chat_messages_image_storage_path_idx
  on public.human_chat_messages (image_storage_path)
  where image_storage_path is not null;

-- ============================================================================
-- CHANNEL MEMBERS TABLE
-- Keep writes blocked for authenticated users (service role handles writes),
-- but allow controlled SELECT so other policies can safely reference this table.
-- ============================================================================

drop policy if exists "human_chat_channel_members_select_admin" on public.human_chat_channel_members;
create policy "human_chat_channel_members_select_admin"
  on public.human_chat_channel_members
  for select
  to authenticated
  using (public.is_admin());

drop policy if exists "human_chat_channel_members_select_own" on public.human_chat_channel_members;
create policy "human_chat_channel_members_select_own"
  on public.human_chat_channel_members
  for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "human_chat_channel_members_select_channel_owner" on public.human_chat_channel_members;
create policy "human_chat_channel_members_select_channel_owner"
  on public.human_chat_channel_members
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.human_chat_channels c
      where c.id = human_chat_channel_members.channel_id
        and c.owner_id = auth.uid()
    )
  );

-- ============================================================================
-- HUMAN CHAT CHANNELS
-- Visibility logic:
-- - admin: always
-- - owner: always
-- - no allowlist rows for channel: visible to all authenticated users
-- - allowlist rows exist: only listed users can see
-- ============================================================================

drop policy if exists "human_chat_channels_select_all" on public.human_chat_channels;
drop policy if exists "human_chat_channels_select_visible" on public.human_chat_channels;
create policy "human_chat_channels_select_visible"
  on public.human_chat_channels
  for select
  to authenticated
  using (
    public.is_admin()
    or owner_id = auth.uid()
    or not exists (
      select 1
      from public.human_chat_channel_members m
      where m.channel_id = human_chat_channels.id
    )
    or exists (
      select 1
      from public.human_chat_channel_members m
      where m.channel_id = human_chat_channels.id
        and m.user_id = auth.uid()
    )
  );

-- ============================================================================
-- HUMAN CHAT MESSAGES
-- Mirror channel visibility for reads and require channel visibility for writes.
-- ============================================================================

drop policy if exists "human_chat_messages_select_all" on public.human_chat_messages;
drop policy if exists "human_chat_messages_select_visible" on public.human_chat_messages;
create policy "human_chat_messages_select_visible"
  on public.human_chat_messages
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.human_chat_channels c
      where c.id = human_chat_messages.channel_id
        and (
          public.is_admin()
          or c.owner_id = auth.uid()
          or not exists (
            select 1
            from public.human_chat_channel_members m
            where m.channel_id = c.id
          )
          or exists (
            select 1
            from public.human_chat_channel_members m
            where m.channel_id = c.id
              and m.user_id = auth.uid()
          )
        )
    )
  );

drop policy if exists "human_chat_messages_insert_authenticated" on public.human_chat_messages;
create policy "human_chat_messages_insert_authenticated"
  on public.human_chat_messages
  for insert
  to authenticated
  with check (
    author_id = auth.uid()
    and exists (
      select 1
      from public.human_chat_channels c
      where c.id = human_chat_messages.channel_id
        and (
          public.is_admin()
          or c.owner_id = auth.uid()
          or not exists (
            select 1
            from public.human_chat_channel_members m
            where m.channel_id = c.id
          )
          or exists (
            select 1
            from public.human_chat_channel_members m
            where m.channel_id = c.id
              and m.user_id = auth.uid()
          )
        )
    )
  );

drop policy if exists "human_chat_messages_update_author" on public.human_chat_messages;
create policy "human_chat_messages_update_author"
  on public.human_chat_messages
  for update
  to authenticated
  using (
    (author_id = auth.uid() or public.is_admin())
    and exists (
      select 1
      from public.human_chat_channels c
      where c.id = human_chat_messages.channel_id
        and (
          public.is_admin()
          or c.owner_id = auth.uid()
          or not exists (
            select 1
            from public.human_chat_channel_members m
            where m.channel_id = c.id
          )
          or exists (
            select 1
            from public.human_chat_channel_members m
            where m.channel_id = c.id
              and m.user_id = auth.uid()
          )
        )
    )
  )
  with check (
    (author_id = auth.uid() or public.is_admin())
    and exists (
      select 1
      from public.human_chat_channels c
      where c.id = human_chat_messages.channel_id
        and (
          public.is_admin()
          or c.owner_id = auth.uid()
          or not exists (
            select 1
            from public.human_chat_channel_members m
            where m.channel_id = c.id
          )
          or exists (
            select 1
            from public.human_chat_channel_members m
            where m.channel_id = c.id
              and m.user_id = auth.uid()
          )
        )
    )
  );

drop policy if exists "human_chat_messages_delete_author" on public.human_chat_messages;
create policy "human_chat_messages_delete_author"
  on public.human_chat_messages
  for delete
  to authenticated
  using (
    (author_id = auth.uid() or public.is_admin())
    and exists (
      select 1
      from public.human_chat_channels c
      where c.id = human_chat_messages.channel_id
        and (
          public.is_admin()
          or c.owner_id = auth.uid()
          or not exists (
            select 1
            from public.human_chat_channel_members m
            where m.channel_id = c.id
          )
          or exists (
            select 1
            from public.human_chat_channel_members m
            where m.channel_id = c.id
              and m.user_id = auth.uid()
          )
        )
    )
  );

-- ============================================================================
-- HUMAN CHAT MESSAGE REACTIONS
-- Tie reaction visibility and writes to channel access.
-- ============================================================================

drop policy if exists "human_chat_message_reactions_select_auth" on public.human_chat_message_reactions;
drop policy if exists "human_chat_message_reactions_select_visible" on public.human_chat_message_reactions;
create policy "human_chat_message_reactions_select_visible"
  on public.human_chat_message_reactions
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.human_chat_messages fm
      join public.human_chat_channels c on c.id = fm.channel_id
      where fm.id = human_chat_message_reactions.message_id
        and (
          public.is_admin()
          or c.owner_id = auth.uid()
          or not exists (
            select 1
            from public.human_chat_channel_members m
            where m.channel_id = c.id
          )
          or exists (
            select 1
            from public.human_chat_channel_members m
            where m.channel_id = c.id
              and m.user_id = auth.uid()
          )
        )
    )
  );

drop policy if exists "human_chat_message_reactions_insert_own" on public.human_chat_message_reactions;
create policy "human_chat_message_reactions_insert_own"
  on public.human_chat_message_reactions
  for insert
  to authenticated
  with check (
    user_id = auth.uid()
    and exists (
      select 1
      from public.human_chat_messages fm
      join public.human_chat_channels c on c.id = fm.channel_id
      where fm.id = human_chat_message_reactions.message_id
        and (
          public.is_admin()
          or c.owner_id = auth.uid()
          or not exists (
            select 1
            from public.human_chat_channel_members m
            where m.channel_id = c.id
          )
          or exists (
            select 1
            from public.human_chat_channel_members m
            where m.channel_id = c.id
              and m.user_id = auth.uid()
          )
        )
    )
  );

drop policy if exists "human_chat_message_reactions_delete_own" on public.human_chat_message_reactions;
create policy "human_chat_message_reactions_delete_own"
  on public.human_chat_message_reactions
  for delete
  to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1
      from public.human_chat_messages fm
      join public.human_chat_channels c on c.id = fm.channel_id
      where fm.id = human_chat_message_reactions.message_id
        and (
          public.is_admin()
          or c.owner_id = auth.uid()
          or not exists (
            select 1
            from public.human_chat_channel_members m
            where m.channel_id = c.id
          )
          or exists (
            select 1
            from public.human_chat_channel_members m
            where m.channel_id = c.id
              and m.user_id = auth.uid()
          )
        )
    )
  );

-- ============================================================================
-- STORAGE: chat-uploads
-- Harden object reads:
-- - allow owner/admin directly
-- - allow users with access to a human/AI message that references the object
-- ============================================================================

drop policy if exists "chat_uploads_select_all" on storage.objects;
drop policy if exists "chat_uploads_select_visible" on storage.objects;
create policy "chat_uploads_select_visible"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'chat-uploads'
    and (
      public.is_admin()
      or (storage.foldername(name))[1] = auth.uid()::text
      or exists (
        select 1
        from public.human_chat_messages fm
        join public.human_chat_channels c on c.id = fm.channel_id
        where fm.image_storage_path = name
          and (
            public.is_admin()
            or c.owner_id = auth.uid()
            or not exists (
              select 1
              from public.human_chat_channel_members m
              where m.channel_id = c.id
            )
            or exists (
              select 1
              from public.human_chat_channel_members m
              where m.channel_id = c.id
                and m.user_id = auth.uid()
            )
          )
      )
      or exists (
        select 1
        from public.chat_messages cm
        join public.chat_threads ct on ct.id = cm.thread_id
        where cm.image_storage_path = name
          and (
            public.is_admin()
            or ct.owner_id = auth.uid()
            or ct.is_shared = true
          )
      )
    )
  );
