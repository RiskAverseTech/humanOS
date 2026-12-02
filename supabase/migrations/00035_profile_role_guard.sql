-- ============================================================================
-- HumanOS – Migration 00035: members cannot change their own role
-- ============================================================================
--
-- The own-profile policy (profiles_update_own) lets a member update their own
-- row, and nothing limited which columns. A signed-in member could therefore
-- set their own role to 'admin' by writing to the table directly, without going
-- through the app. This trigger closes that: for requests made with a member's
-- session, the role may only change when the caller is already an
-- administrator, and a profile can never be re-pointed at another user.
--
-- Server-side code using the service role (the admin screen's role change, the
-- signup trigger) is unaffected.
--
-- Safe to apply more than once, and safe to apply before or after 00033.

create schema if not exists private;
revoke all on schema private from public, anon;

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

drop trigger if exists protect_profile_identity on public.profiles;
create trigger protect_profile_identity before update on public.profiles
  for each row execute function private.protect_profile_identity();
