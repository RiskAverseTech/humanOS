-- ============================================================================
-- HumanOS – Shared Platform Name
-- Migration 00015
-- ============================================================================

ALTER TABLE public.app_settings
  ADD COLUMN IF NOT EXISTS platform_name text NOT NULL DEFAULT 'HumanOS';

UPDATE public.app_settings
SET platform_name = COALESCE(NULLIF(TRIM(platform_name), ''), 'HumanOS')
WHERE id = true;

