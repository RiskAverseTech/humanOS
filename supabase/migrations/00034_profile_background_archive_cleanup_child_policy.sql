-- ============================================================================
-- HumanOS – Migration 00034
-- Per-profile background colour, atomic archive-source removal, and
-- administrator-controlled defaults for the child role.
-- ============================================================================

-- 1. Background colour follows the member across devices instead of living in
--    one browser's local storage.
alter table public.profiles
  add column if not exists custom_bg_enabled boolean not null default false;
alter table public.profiles
  add column if not exists custom_bg_color text not null default '#f3f7ff';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'profiles_custom_bg_color_check'
  ) then
    alter table public.profiles
      add constraint profiles_custom_bg_color_check
      check (custom_bg_color ~ '^#([0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$');
  end if;
end $$;

-- 2. What the child role may use. Both default to the restrictive setting:
--    one text model family, no image or video generation. An administrator can
--    widen either in Settings. Enforced by the server routes, not by prompts.
alter table public.app_settings
  add column if not exists child_all_chat_models boolean not null default false;
alter table public.app_settings
  add column if not exists child_media_generation boolean not null default false;

-- 3. Remove an imported archive source and everything under it in one
--    transaction. Spaces, channels, messages and attachments cascade from
--    archive_sources; import jobs only null their reference, so they are
--    deleted here first. Runs with the caller's rights: archive tables are
--    admin-only under row-level security, and the explicit check gives a clear
--    error instead of a silent no-op.
create or replace function public.delete_archive_source(p_source_id uuid)
returns boolean
language plpgsql security invoker set search_path = '' as $$
declare
  removed boolean;
begin
  if not public.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  delete from public.archive_import_jobs where source_id = p_source_id;
  delete from public.archive_sources where id = p_source_id;
  removed := found;
  return removed;
end;
$$;
revoke all on function public.delete_archive_source(uuid) from public, anon;
grant execute on function public.delete_archive_source(uuid) to authenticated;

-- 4. The Claude chat model the app pins (Claude Sonnet 4) was retired by its
--    provider; the app now uses the current Claude Sonnet, which is priced
--    lower. Move the estimate defaults, and existing rows that still hold the
--    old defaults. Rows an administrator has edited are left alone.
alter table public.app_settings
  alter column billing_anthropic_sonnet_input_per_mtok set default 2,
  alter column billing_anthropic_sonnet_output_per_mtok set default 10;
update public.app_settings
set billing_anthropic_sonnet_input_per_mtok = 2,
    billing_anthropic_sonnet_output_per_mtok = 10
where billing_anthropic_sonnet_input_per_mtok = 3
  and billing_anthropic_sonnet_output_per_mtok = 15;
