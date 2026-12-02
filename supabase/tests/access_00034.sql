-- Tests for migration 00034. Run by supabase/tests/run.sh; every row is rolled back.
begin;
insert into private.installation_settings values (true, 'admin@example.invalid');
insert into auth.users (id,email) values ('00000000-0000-4000-8000-0000000000a1','admin@example.invalid');
insert into public.invitations (email,role,invited_by) values
 ('member@example.invalid','partner','00000000-0000-4000-8000-0000000000a1'),
 ('child@example.invalid','child','00000000-0000-4000-8000-0000000000a1');
insert into auth.users (id,email) values
 ('00000000-0000-4000-8000-0000000000a2','member@example.invalid'),
 ('00000000-0000-4000-8000-0000000000a3','child@example.invalid');

-- Two imported sources, each with a channel and an import job.
insert into public.archive_sources (id,provider,source_name,imported_by) values
 ('30000000-0000-4000-8000-000000000001','discord_chat_exporter','remove me','00000000-0000-4000-8000-0000000000a1'),
 ('30000000-0000-4000-8000-000000000002','discord_chat_exporter','keep me','00000000-0000-4000-8000-0000000000a1');
insert into public.archive_channels (id,source_id,external_id,name) values
 ('31000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','c1','general'),
 ('31000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000002','c2','general');
insert into public.archive_import_jobs (provider,source_name,dry_run,created_by,source_id,idempotency_key) values
 ('discord_chat_exporter','remove me',false,'00000000-0000-4000-8000-0000000000a1','30000000-0000-4000-8000-000000000001','k1'),
 ('discord_chat_exporter','keep me',false,'00000000-0000-4000-8000-0000000000a1','30000000-0000-4000-8000-000000000002','k2');

-- Defaults are the restrictive ones.
do $$ begin
  if (select child_all_chat_models or child_media_generation from public.app_settings where id) then
    raise exception 'TEST FAILED: child defaults are not restrictive';
  end if;
  if (select custom_bg_enabled from public.profiles limit 1) then
    raise exception 'TEST FAILED: custom background on by default';
  end if;
end $$;

set local role authenticated;

-- A member (not an admin) cannot remove a source, cannot see archives, and
-- cannot widen the child policy.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-0000000000a2',true);
do $$ begin
  begin
    perform public.delete_archive_source('30000000-0000-4000-8000-000000000001');
    raise exception 'TEST FAILED: member removed an archive source';
  exception when insufficient_privilege then null; end;
  if exists (select 1 from public.archive_sources) then raise exception 'TEST FAILED: member can read archive sources'; end if;
  update public.app_settings set child_all_chat_models = true, child_media_generation = true where id;
  -- Members may set their own background colour, but only to a hex colour.
  update public.profiles set custom_bg_enabled = true, custom_bg_color = '#abc' where user_id = auth.uid();
  begin
    update public.profiles set custom_bg_color = 'url(javascript:alert(1))' where user_id = auth.uid();
    raise exception 'TEST FAILED: non-hex background colour accepted';
  exception when check_violation then null; end;
end $$;

-- The child role is in the same position.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-0000000000a3',true);
do $$ begin
  begin
    perform public.delete_archive_source('30000000-0000-4000-8000-000000000001');
    raise exception 'TEST FAILED: child removed an archive source';
  exception when insufficient_privilege then null; end;
  update public.app_settings set child_media_generation = true where id;
end $$;

-- The administrator removes one source: its channel and job go with it, the other source is untouched.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-0000000000a1',true);
do $$ begin
  if (select child_all_chat_models or child_media_generation from public.app_settings where id) then
    raise exception 'TEST FAILED: a non-admin changed the child policy';
  end if;
  if not public.delete_archive_source('30000000-0000-4000-8000-000000000001') then
    raise exception 'TEST FAILED: admin removal reported nothing removed';
  end if;
  if public.delete_archive_source('30000000-0000-4000-8000-000000000001') then
    raise exception 'TEST FAILED: second removal reported success';
  end if;
  if (select count(*) from public.archive_sources) <> 1 then raise exception 'TEST FAILED: wrong sources left'; end if;
  if (select count(*) from public.archive_channels) <> 1 then raise exception 'TEST FAILED: channels did not cascade'; end if;
  if (select count(*) from public.archive_import_jobs) <> 1 then raise exception 'TEST FAILED: jobs not removed with their source'; end if;
  if not exists (select 1 from public.archive_sources where source_name = 'keep me') then raise exception 'TEST FAILED: removed the wrong source'; end if;
  update public.app_settings set child_all_chat_models = true where id;
  if not (select child_all_chat_models from public.app_settings where id) then
    raise exception 'TEST FAILED: admin could not change the child policy';
  end if;
end $$;

reset role;
-- Signed-out callers cannot execute the function at all.
set local role anon;
do $$ begin
  begin
    perform public.delete_archive_source('30000000-0000-4000-8000-000000000002');
    raise exception 'TEST FAILED: anon executed delete_archive_source';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
rollback;
