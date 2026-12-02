-- Migration 00036 with channel allowlists (00020, 00033): activity about a
-- restricted channel reaches only the people who can open that channel.
begin;
insert into private.installation_settings values (true, 'admin@example.invalid');
insert into auth.users (id,email) values ('00000000-0000-4000-8000-0000000000e1','admin@example.invalid');
insert into public.invitations (email,role,invited_by) values
 ('owner@example.invalid','partner','00000000-0000-4000-8000-0000000000e1'),
 ('member@example.invalid','partner','00000000-0000-4000-8000-0000000000e1'),
 ('outsider@example.invalid','child','00000000-0000-4000-8000-0000000000e1');
insert into auth.users (id,email) values
 ('00000000-0000-4000-8000-0000000000e2','owner@example.invalid'),
 ('00000000-0000-4000-8000-0000000000e3','member@example.invalid'),
 ('00000000-0000-4000-8000-0000000000e4','outsider@example.invalid');

insert into public.human_chat_channels (id,owner_id,name) values
 ('60000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-0000000000e2','parents-only'),
 ('60000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-0000000000e2','everyone');
insert into public.human_chat_channel_members (channel_id,user_id) values
 ('60000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-0000000000e3');
insert into public.human_chat_messages (id,channel_id,author_id,content) values
 ('61000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-0000000000e2','the surprise party is on Friday');

-- The app logs message events with the channel id, and sometimes with the message id.
insert into public.activity_events (actor_user_id,category,entity_type,entity_id,action,title,href) values
 ('00000000-0000-4000-8000-0000000000e2','human_chat','human_chat_message','60000000-0000-4000-8000-000000000001','message_posted','the surprise party is on Friday','/channels/1'),
 ('00000000-0000-4000-8000-0000000000e2','human_chat','human_chat_message','61000000-0000-4000-8000-000000000001','updated','the surprise party is on Saturday','/channels/1'),
 ('00000000-0000-4000-8000-0000000000e2','human_chat','human_chat_channel','60000000-0000-4000-8000-000000000001','updated','Updated access for #parents-only','/channels/1'),
 ('00000000-0000-4000-8000-0000000000e2','human_chat','human_chat_message','60000000-0000-4000-8000-000000000002','message_posted','hello everyone','/channels/2');

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-0000000000e4',true);  -- not on the allowlist
do $$
declare seen text;
begin
  select string_agg(title, ' | ' order by title) into seen from public.activity_events;
  if seen is distinct from 'hello everyone' then
    raise exception 'TEST FAILED: someone outside the restricted channel sees: %', coalesce(seen,'(nothing)');
  end if;
end $$;

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-0000000000e3',true);  -- on the allowlist
do $$ begin
  if (select count(*) from public.activity_events) <> 4 then
    raise exception 'TEST FAILED: a channel member does not see the channel''s activity';
  end if;
end $$;
reset role;
rollback;
