-- Add private Discord-style profile card fields.
-- Safe/additive: no existing profile data is deleted or rewritten.

alter table public.profiles
  add column if not exists profile_handle text,
  add column if not exists profile_status text,
  add column if not exists profile_bio text,
  add column if not exists profile_banner_url text,
  add column if not exists profile_accent_color text,
  add column if not exists profile_badges text[] default '{}'::text[],
  add column if not exists favorite_games text[] default '{}'::text[];

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'profiles_profile_handle_length_check'
  ) then
    alter table public.profiles
      add constraint profiles_profile_handle_length_check
      check (profile_handle is null or char_length(profile_handle) <= 32);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'profiles_profile_status_length_check'
  ) then
    alter table public.profiles
      add constraint profiles_profile_status_length_check
      check (profile_status is null or char_length(profile_status) <= 80);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'profiles_profile_bio_length_check'
  ) then
    alter table public.profiles
      add constraint profiles_profile_bio_length_check
      check (profile_bio is null or char_length(profile_bio) <= 280);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'profiles_profile_accent_color_check'
  ) then
    alter table public.profiles
      add constraint profiles_profile_accent_color_check
      check (profile_accent_color is null or profile_accent_color ~ '^#[0-9A-Fa-f]{6}$');
  end if;
end $$;
