-- ============================================================================
-- HumanOS – Per-user navigation order
-- Migration 00016
-- ============================================================================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS nav_order text[];

