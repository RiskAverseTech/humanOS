-- Tests for migration 00035 (profile role guard). Run by supabase/tests/run.sh; every row is rolled back.
begin;
insert into private.installation_settings values (true, 'admin@example.invalid');
insert into auth.users (id,email) values ('00000000-0000-4000-8000-0000000000b1','admin@example.invalid');
insert into public.invitations (email,role,invited_by) values
 ('member@example.invalid','partner','00000000-0000-4000-8000-0000000000b1'),
 ('child@example.invalid','child','00000000-0000-4000-8000-0000000000b1');
insert into auth.users (id,email) values
 ('00000000-0000-4000-8000-0000000000b2','member@example.invalid'),
 ('00000000-0000-4000-8000-0000000000b3','child@example.invalid');

do $$ begin
  if (select role from public.profiles where user_id='00000000-0000-4000-8000-0000000000b1') <> 'admin' then
    raise exception 'TEST SETUP FAILED: bootstrap administrator did not get the admin role';
  end if;
end $$;

set local role authenticated;

-- A member cannot make themselves an administrator, but can still edit their own profile.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-0000000000b2',true);
do $$ begin
  begin
    update public.profiles set role='admin' where user_id=auth.uid();
    raise exception 'TEST FAILED: member promoted themselves to admin';
  exception when insufficient_privilege then null; end;
  begin
    update public.profiles set user_id='00000000-0000-4000-8000-0000000000b1' where user_id=auth.uid();
    raise exception 'TEST FAILED: member re-pointed their profile at another user';
  exception when insufficient_privilege or unique_violation then null; end;
  update public.profiles set display_name='Synthetic member' where user_id=auth.uid();
  if (select display_name from public.profiles where user_id=auth.uid()) <> 'Synthetic member' then
    raise exception 'TEST FAILED: ordinary profile edit was blocked';
  end if;
end $$;

-- Neither can a child account.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-0000000000b3',true);
do $$ begin
  begin
    update public.profiles set role='partner' where user_id=auth.uid();
    raise exception 'TEST FAILED: child changed their own role';
  exception when insufficient_privilege then null; end;
end $$;

-- An administrator's own session may change a role.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-0000000000b1',true);
do $$ begin
  update public.profiles set role='child' where user_id='00000000-0000-4000-8000-0000000000b2';
end $$;
reset role;
do $$ begin
  if (select role from public.profiles where user_id='00000000-0000-4000-8000-0000000000b2') <> 'child' then
    raise exception 'TEST FAILED: administrator could not change a member role';
  end if;
  if (select role from public.profiles where user_id='00000000-0000-4000-8000-0000000000b3') <> 'child' then
    raise exception 'TEST FAILED: child role changed';
  end if;
end $$;

-- Server-side code (service role) is unaffected.
set local role service_role;
update public.profiles set role='partner' where user_id='00000000-0000-4000-8000-0000000000b2';
reset role;
do $$ begin
  if (select role from public.profiles where user_id='00000000-0000-4000-8000-0000000000b2') <> 'partner' then
    raise exception 'TEST FAILED: service role could not change a role';
  end if;
end $$;
rollback;
