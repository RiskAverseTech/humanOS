-- ============================================================================
-- HumanOS – Migration 00036
-- Three access rules that were missing. Safe to apply more than once.
-- ============================================================================

create schema if not exists private;
revoke all on schema private from public, anon;
-- Row-level-security policies below call helpers in this schema as the signed-in
-- member. Usage on the schema exposes nothing by itself: every object in it keeps
-- its own grants, and the schema is not served by the Data API.
grant usage on schema private to authenticated;

-- ----------------------------------------------------------------------------
-- 1. The activity feed shows a member only what they could open themselves.
--
-- Every action writes a row to activity_events with the item's title: a note
-- title, a file name, a to-do, the first words of an AI prompt, a chat
-- message. The table was readable by every signed-in member (USING (true)), so
-- private items leaked through the feed even though the items themselves were
-- protected.
--
-- An event is now visible to its own author, and to anyone who can read the
-- item it points at. "Can read" is asked of the item's own table with the
-- caller's rights, so the feed follows whatever rules protect that table,
-- including rules added later, and follows the item when its sharing changes.
-- Events about items that no longer exist are visible to their author only.
-- ----------------------------------------------------------------------------
create or replace function private.can_see_activity_event(p_entity_type text, p_entity_id text)
returns boolean
language plpgsql stable security invoker set search_path = '' as $$
declare
  v_id uuid;
  v_found boolean := false;
begin
  if auth.uid() is null or p_entity_id is null then
    return false;
  end if;

  begin
    v_id := p_entity_id::uuid;
  exception when others then
    v_id := null;
  end;

  -- The app has not always stored the same kind of id for the same kind of
  -- event (a message event may carry its thread or channel id), so each kind
  -- is looked up wherever it may live.
  if v_id is not null then
    case p_entity_type
      when 'note' then
        return exists (select 1 from public.notes where id = v_id);
      when 'document' then
        return exists (select 1 from public.documents where id = v_id);
      when 'todo_card' then
        return exists (select 1 from public.todo_cards where id = v_id);
      when 'todo_item' then
        return exists (select 1 from public.todo_items where id = v_id)
            or exists (select 1 from public.todo_cards where id = v_id);
      when 'ai_chat_thread' then
        return exists (select 1 from public.chat_threads where id = v_id);
      when 'ai_chat_message' then
        return exists (select 1 from public.chat_threads where id = v_id)
            or exists (select 1 from public.chat_messages where id = v_id);
      when 'human_chat_channel' then
        return exists (select 1 from public.human_chat_channels where id = v_id);
      when 'human_chat_message' then
        return exists (select 1 from public.human_chat_channels where id = v_id)
            or exists (select 1 from public.human_chat_messages where id = v_id);
      when 'image' then
        if exists (select 1 from public.generated_images where id = v_id) then
          return true;
        end if;
        if to_regclass('public.meme_images') is not null then
          execute 'select exists (select 1 from public.meme_images where id = $1)' into v_found using v_id;
        end if;
        return v_found;
      else
        return false;
    end case;
  end if;

  -- Older image events stored a storage path instead of an id.
  if p_entity_type = 'image' and to_regclass('public.meme_images') is not null then
    execute 'select exists (select 1 from public.meme_images where storage_path = $1)' into v_found using p_entity_id;
    return v_found;
  end if;
  return false;
end;
$$;
revoke all on function private.can_see_activity_event(text, text) from public, anon;
grant execute on function private.can_see_activity_event(text, text) to authenticated;

drop policy if exists "Authenticated users can read activity events" on public.activity_events;
drop policy if exists "activity_events_select_visible" on public.activity_events;
create policy "activity_events_select_visible"
  on public.activity_events for select
  to authenticated
  using (
    actor_user_id = auth.uid()
    or private.can_see_activity_event(entity_type, entity_id)
  );

-- ----------------------------------------------------------------------------
-- 2. A shared item can be edited by members, but not taken over or hidden.
--
-- The policies that let members edit shared notes, documents, to-do lists and
-- AI threads did not limit which columns they could change. Combined with the
-- owner's own policy, a member could set owner_id to themselves and is_shared
-- to false in one statement: the item became theirs, and private.
--
-- From a member's session, ownership never changes, and only the owner (or an
-- administrator) may change whether an item is shared.
-- ----------------------------------------------------------------------------
create or replace function private.protect_item_ownership()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if current_user in ('anon', 'authenticated') then
    if new.owner_id is distinct from old.owner_id then
      raise exception 'Ownership of an item cannot be changed' using errcode = '42501';
    end if;
    if new.is_shared is distinct from old.is_shared
       and old.owner_id is distinct from auth.uid()
       and not public.is_admin() then
      raise exception 'Only the owner can change whether an item is shared' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.protect_item_ownership() from public, anon, authenticated;

drop trigger if exists protect_item_ownership on public.notes;
create trigger protect_item_ownership before update on public.notes
  for each row execute function private.protect_item_ownership();
drop trigger if exists protect_item_ownership on public.documents;
create trigger protect_item_ownership before update on public.documents
  for each row execute function private.protect_item_ownership();
drop trigger if exists protect_item_ownership on public.todo_cards;
create trigger protect_item_ownership before update on public.todo_cards
  for each row execute function private.protect_item_ownership();
drop trigger if exists protect_item_ownership on public.chat_threads;
create trigger protect_item_ownership before update on public.chat_threads
  for each row execute function private.protect_item_ownership();

-- ----------------------------------------------------------------------------
-- 3. Members write their own user messages and nothing else.
--
-- The insert policies on chat_messages checked only that the thread was the
-- member's or shared. A member could therefore insert a message with role
-- 'assistant' or 'system', or with another member's sender_id. A forged
-- assistant turn is read back to the model as its own earlier words, which
-- undermines the safety instructions given to child accounts.
--
-- This restrictive policy is ANDed with the existing ones. The assistant's
-- replies are written by the server with the service role, which is not
-- subject to row-level security.
-- ----------------------------------------------------------------------------
drop policy if exists "chat_messages_insert_user_only" on public.chat_messages;
create policy "chat_messages_insert_user_only"
  on public.chat_messages as restrictive for insert
  to authenticated
  with check (
    role = 'user'
    and (sender_id is null or sender_id = auth.uid())
  );
