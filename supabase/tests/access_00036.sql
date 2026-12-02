-- Tests for migration 00036: who may read the activity feed, who may change an
-- item's owner or sharing, and who may write which chat messages.
-- Run by supabase/tests/run.sh; every row is rolled back.
begin;
insert into private.installation_settings values (true, 'admin@example.invalid');
insert into auth.users (id,email) values ('00000000-0000-4000-8000-0000000000d1','admin@example.invalid');
insert into public.invitations (email,role,invited_by) values
 ('owner@example.invalid','partner','00000000-0000-4000-8000-0000000000d1'),
 ('child@example.invalid','child','00000000-0000-4000-8000-0000000000d1');
insert into auth.users (id,email) values
 ('00000000-0000-4000-8000-0000000000d2','owner@example.invalid'),
 ('00000000-0000-4000-8000-0000000000d3','child@example.invalid');

-- The owner's items: some private, some shared.
insert into public.notes (id,owner_id,title,content,is_shared) values
 ('40000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-0000000000d2','private diary','{}',false),
 ('40000000-0000-4000-8000-0000000000a2','00000000-0000-4000-8000-0000000000d2','shopping list','{}',true);
insert into public.documents (id,owner_id,file_name,storage_path,mime_type,is_shared) values
 ('41000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-0000000000d2','taxes.pdf','d2/taxes.pdf','application/pdf',false),
 ('41000000-0000-4000-8000-0000000000a2','00000000-0000-4000-8000-0000000000d2','menu.pdf','d2/menu.pdf','application/pdf',true);
insert into public.todo_cards (id,owner_id,title,is_shared) values
 ('42000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-0000000000d2','private chores',false),
 ('42000000-0000-4000-8000-0000000000a2','00000000-0000-4000-8000-0000000000d2','house chores',true);
insert into public.chat_threads (id,owner_id,title,model,is_shared) values
 ('50000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-0000000000d2','private thread','m',false),
 ('50000000-0000-4000-8000-0000000000a2','00000000-0000-4000-8000-0000000000d2','shared thread','m',true),
 ('50000000-0000-4000-8000-0000000000a3','00000000-0000-4000-8000-0000000000d3','child thread','m',false);

-- What the app logged while the owner worked. Entity ids are what the app really stores:
-- an AI message event carries its thread id, a to-do item event may carry its card id.
insert into public.activity_events (actor_user_id,category,entity_type,entity_id,action,title,href) values
 ('00000000-0000-4000-8000-0000000000d2','notes','note','40000000-0000-4000-8000-0000000000a1','created','private diary','/notes/a1'),
 ('00000000-0000-4000-8000-0000000000d2','notes','note','40000000-0000-4000-8000-0000000000a2','created','shopping list','/notes/a2'),
 ('00000000-0000-4000-8000-0000000000d2','vault','document','41000000-0000-4000-8000-0000000000a1','created','taxes.pdf','/vault'),
 ('00000000-0000-4000-8000-0000000000d2','vault','document','41000000-0000-4000-8000-0000000000a2','created','menu.pdf','/vault'),
 ('00000000-0000-4000-8000-0000000000d2','todos','todo_item','42000000-0000-4000-8000-0000000000a1','created','call the lawyer','/todos'),
 ('00000000-0000-4000-8000-0000000000d2','todos','todo_item','42000000-0000-4000-8000-0000000000a2','created','buy milk','/todos'),
 ('00000000-0000-4000-8000-0000000000d2','ai_chat','ai_chat_message','50000000-0000-4000-8000-0000000000a1','message_posted','how do I tell my boss I am quitting','/chat/a1'),
 ('00000000-0000-4000-8000-0000000000d2','ai_chat','ai_chat_message','50000000-0000-4000-8000-0000000000a2','message_posted','what is for dinner','/chat/a2'),
 ('00000000-0000-4000-8000-0000000000d2','notes','note','49999999-0000-4000-8000-000000000000','deleted','a note that no longer exists','/notes'),
 ('00000000-0000-4000-8000-0000000000d2','images','image','d2/not-a-uuid.png','created','an image logged by storage path','/images'),
 ('00000000-0000-4000-8000-0000000000d2','notes','something_new','40000000-0000-4000-8000-0000000000a2','created','an event of an unknown kind','/notes');

set local role authenticated;

-- ---------------------------------------------------------------------------
-- The activity feed shows a member only what they could open themselves.
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-0000000000d3',true);  -- the child account
do $$
declare seen text;
begin
  select string_agg(title, ' | ' order by title) into seen from public.activity_events;
  if seen is distinct from 'buy milk | menu.pdf | shopping list | what is for dinner' then
    raise exception 'TEST FAILED: the child''s activity feed shows: %', coalesce(seen,'(nothing)');
  end if;
  -- A member's own events are always visible to them, whatever they point at.
  insert into public.activity_events (actor_user_id,category,entity_type,entity_id,action,title,href)
  values (auth.uid(),'notes','note','49999999-0000-4000-8000-000000000001','deleted','my own deleted note','/notes');
  if not exists (select 1 from public.activity_events where title = 'my own deleted note') then
    raise exception 'TEST FAILED: a member cannot see their own event';
  end if;
end $$;

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-0000000000d2',true);  -- the owner
do $$ begin
  if (select count(*) from public.activity_events where actor_user_id = auth.uid()) <> 11 then
    raise exception 'TEST FAILED: the owner does not see all of their own events';
  end if;
  if exists (select 1 from public.activity_events where title = 'my own deleted note') then
    raise exception 'TEST FAILED: the owner sees the child''s event about an item nobody else can open';
  end if;
end $$;

-- Administrators get no special view of private activity.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-0000000000d1',true);
do $$ begin
  if exists (select 1 from public.activity_events where title in ('private diary','taxes.pdf','how do I tell my boss I am quitting')) then
    raise exception 'TEST FAILED: the administrator can read private activity';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- A shared item can be edited by members, but not taken over or hidden.
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-0000000000d3',true);
do $$
declare t text;
begin
  foreach t in array array['notes','documents','todo_cards','chat_threads'] loop
    begin
      execute format('update public.%I set owner_id = auth.uid() where is_shared and owner_id <> auth.uid()', t);
      raise exception 'TEST FAILED: took ownership of a shared row in %', t;
    exception when insufficient_privilege then null; end;
    begin
      execute format('update public.%I set owner_id = auth.uid(), is_shared = false where is_shared and owner_id <> auth.uid()', t);
      raise exception 'TEST FAILED: took ownership and hid a shared row in %', t;
    exception when insufficient_privilege then null; end;
    begin
      execute format('update public.%I set is_shared = false where is_shared and owner_id <> auth.uid()', t);
      -- Refused either by the guard or by row-level security; what matters is that nothing changed.
    exception when insufficient_privilege then null; end;
  end loop;
  -- Ordinary shared editing still works.
  update public.notes set title = 'shopping list (edited)' where id = '40000000-0000-4000-8000-0000000000a2';
  if not found then raise exception 'TEST FAILED: a member can no longer edit a shared note'; end if;
end $$;
reset role;
do $$
declare n int;
begin
  select (select count(*) from public.notes where owner_id = '00000000-0000-4000-8000-0000000000d2' and (id = '40000000-0000-4000-8000-0000000000a2') = is_shared)
       + (select count(*) from public.documents where owner_id = '00000000-0000-4000-8000-0000000000d2' and (id = '41000000-0000-4000-8000-0000000000a2') = is_shared)
       + (select count(*) from public.todo_cards where owner_id = '00000000-0000-4000-8000-0000000000d2' and (id = '42000000-0000-4000-8000-0000000000a2') = is_shared)
       + (select count(*) from public.chat_threads where owner_id = '00000000-0000-4000-8000-0000000000d2' and (id = '50000000-0000-4000-8000-0000000000a2') = is_shared)
    into n;
  if n <> 8 then raise exception 'TEST FAILED: an owner or sharing flag changed (% of 8 rows intact)', n; end if;
end $$;

-- The owner may still change the sharing of their own items.
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-0000000000d2',true);
do $$ begin
  update public.notes set is_shared = false where id = '40000000-0000-4000-8000-0000000000a2';
  if not found then raise exception 'TEST FAILED: the owner cannot make their own note private'; end if;
  update public.notes set is_shared = true where id = '40000000-0000-4000-8000-0000000000a2';
  begin
    update public.notes set owner_id = '00000000-0000-4000-8000-0000000000d3' where id = '40000000-0000-4000-8000-0000000000a2';
    raise exception 'TEST FAILED: ownership was reassigned from a member session';
  exception when insufficient_privilege then null; end;
end $$;

-- ---------------------------------------------------------------------------
-- Members write their own user messages and nothing else.
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-0000000000d3',true);
do $$
declare forged record;
begin
  for forged in
    select * from (values
      ('assistant', null::uuid),
      ('system', null::uuid),
      ('assistant', '00000000-0000-4000-8000-0000000000d2'::uuid),
      ('user', '00000000-0000-4000-8000-0000000000d2'::uuid)
    ) as v(role, sender)
  loop
    begin
      insert into public.chat_messages (thread_id, role, content, sender_id)
      values ('50000000-0000-4000-8000-0000000000a3', forged.role, 'forged', forged.sender);
      raise exception 'TEST FAILED: inserted a % message with sender %', forged.role, coalesce(forged.sender::text,'null');
    exception when insufficient_privilege then null; end;
  end loop;
  insert into public.chat_messages (thread_id, role, content, sender_id)
  values ('50000000-0000-4000-8000-0000000000a3', 'user', 'a real question', auth.uid());
  insert into public.chat_messages (thread_id, role, content)
  values ('50000000-0000-4000-8000-0000000000a3', 'user', 'a question with no sender recorded');
end $$;
reset role;

-- The server, using the service role, writes the assistant's replies.
set local role service_role;
insert into public.chat_messages (thread_id, role, content)
values ('50000000-0000-4000-8000-0000000000a3', 'assistant', 'a real answer');
reset role;
do $$ begin
  if (select count(*) from public.chat_messages where thread_id = '50000000-0000-4000-8000-0000000000a3') <> 3 then
    raise exception 'TEST FAILED: expected exactly the two user messages and one assistant reply';
  end if;
end $$;
rollback;
