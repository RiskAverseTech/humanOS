# Changes in 2.0

What changed since the 0.1.x releases. Upgrade steps are in the README under Database Setup.

## Added

- Installable PWA manifest, app icons, static offline fallback, and service-worker lifecycle handling.
- Last-visited-page restoration when reopening the installed app.
- Foreground unread app badges and unread favicon indicators where supported, without background push delivery.
- Workspace search across Human Chat, AI chat, notes, files, media, and admin archives.
- Member presence heartbeat and online indicators.
- Human channel membership allowlists managed by the owner or administrator.
- Pinning and archive views for Human channels and AI threads.
- Message editing, forwarding, liked-message filtering, and jump-to-original reply previews.
- MP3 attachments, improved image pickers, media viewing, and image pan/zoom controls.
- Channel weather and time bots with configurable timer behavior.
- Profile cards with handles, status, biography, banners, accent colors, badges, and favorite games.
- Platform display-name settings and per-user navigation ordering.
- Meme library and sharing generated media into Human channels.
- xAI video generation and expanded OpenAI image-generation/editing choices.
- Admin archive import (DiscordChatExporter JSON) with dry-run preview, import jobs tracked by id, idempotency, and export tooling.
- Archive browsing and continued conversation with image attachments.
- Archive AI: ask one of the app's chat models a question about an archived channel, with line-number citations (administrators only).
- Administrator removal of an imported archive source, and a colour per source from a fixed palette.
- Link previews in Human Chat and AI threads for any public https link that does not already render as a richer embed.
- Text and DOCX previews in the vault, and downloads that always arrive as attachments.
- Notes metadata for topic, status, people, and dates, plus wiki-link handling and help UI.
- Background colour stored on the member's profile, so it follows them across devices.
- Administrator switches for what the child role may use.

## Changed

- Login defaults to emailed numeric codes with 6-10-digit acceptance, resend cooldown, and email-rate-limit feedback while preserving password login.
- Human and AI chat use improved bottom anchoring, media layout handling, reconciliation, and mobile composer behavior.
- AI chat supports richer image context and prompt controls, with newer Grok model choices and a Grok Vision default.
- The Claude chat model is now `claude-sonnet-5-5`; the previously pinned id was retired by its provider in June 2026 and no longer answered. Threads carrying the old id resolve to the new one.
- The child role's default (one text model, no media generation) is enforced by the chat and image routes on the server, and an administrator can widen it.
- The child safety prompt uses generic wording and no longer states an age.
- Media generation uses server-side persistence and expanded generation/editing flows.
- Dashboard billing estimates, activity presentation, and settings gain richer controls and summaries.
- File uploads default to shared visibility with an explicit private option.
- Emoji/reaction selection and navigation unread indicators gain additional interaction states.
- Error boundaries add recovery behavior and client-error reporting.

## Removed

- The setup helper that called an assumed `exec_sql` RPC; use an ordered, tracked SQL migration workflow.

## SQL Migrations In Order

- `00001`-`00014`: the 0.1.x files. Only comments changed.
- `00015_app_platform_name.sql`: configurable platform display name.
- `00016_profile_nav_order.sql`: per-user navigation ordering.
- `00017_chat_thread_archive.sql`: AI thread archive fields.
- `00018_human_chat_channel_pins.sql`: Human channel pin fields.
- `00019_chat_thread_pins.sql`: AI thread pin fields.
- `00020_human_chat_channel_access.sql`: channel membership allowlist table with RLS.
- `00021_human_chat_message_edits.sql`: message edit timestamp.
- `00022_chat_message_images.sql`: AI message attachment fields.
- `00023_human_chat_bots_weather.sql`: weather-bot channel configuration.
- `00024_human_chat_time_bot.sql`: time-bot channel configuration.
- `00025_human_chat_time_bot_controls.sql`: timer-control fields.
- `00026_meme_images.sql`: meme library metadata and access policies.
- `00027_archives_phase1.sql`: admin-only archive tables, import jobs, and private media bucket.
- `00028_human_chat_rls_hardening.sql`: channel, message, reaction, and attachment restrictions, completed by 00033.
- `00029_archive_channel_continuation_posts.sql`: admin archive continuation posts.
- `00030_archive_channel_posts_image_storage_path.sql`: stored continuation-image reference.
- `00031_profile_cards.sql`: profile-card fields and length/color constraints.
- `00032_public_release_compatibility.sql`: released in 0.1.1. Presence timestamp, supported media MIME types, and administrator configuration with no identity seed. Only its first comment line changed.
- `00033_public_release_access_controls.sql`: nonrecursive channel authorization, qualified attachment lookup, and protection against profile self-promotion.
- `00034_profile_background_archive_cleanup_child_policy.sql`: profile background colour columns, `delete_archive_source()` for atomic administrator-only removal, child-role default switches in `app_settings`, and Claude price-estimate defaults.
- `00035_profile_role_guard.sql`: released in 0.1.2. The profile role guard on its own, for installations that have not applied 00033. Applying both is safe.
- `00036_private_activity_owner_guard_message_roles.sql`: released in 0.1.3. Activity events are readable only by their author and by members who can open the item they refer to; ownership and sharing of notes, documents, to-do lists and AI threads are guarded; members can insert only their own user messages.

No applied migration is renumbered. Releases 0.1.1, 0.1.2 and 0.1.3 shipped 00032, 00035 and 00036 early; an installation coming from one of them applies the files it does not have, in numeric order.

## Environment Variables

- New optional `ARCHIVE_IMPORT_ADMIN_USER_ID` selects the existing administrator for the server-side archive-import CLI.
- Existing Supabase URL, anon key, service-role key, application URL, and optional OpenAI/Anthropic/xAI/GIPHY keys remain; `.env.example` contains blank values only.
- Administrator bootstrap uses trusted SQL in a non-exposed settings table, not an environment variable.

## Dependencies And Tooling

- Next.js 16 and React 19, up from Next.js 14 and React 18. `middleware.ts` is now `proxy.ts`, the chat route runs on the Node.js runtime, and Node.js 22.13 or newer is required.
- `npm run lint` runs the ESLint CLI with a flat config (`eslint.config.mjs`). One new rule, `react-hooks/set-state-in-effect`, is reported as a warning: it flags existing effects that work and are due a rework.
- One new runtime dependency, `mammoth`, for DOCX previews in the vault.
- `npm audit` reported 19 affected packages before these upgrades (2 critical, `next` among them) and none after, as of December 1, 2026.
- The Anthropic SDK stays on 0.78. Version 1.0 moves to a newer API version with breaking changes and belongs with a test against the live API; server-side refusal fallback comes with it.
- `supabase/tests/run.sh` applies every migration to a throwaway PostgreSQL cluster and runs the access tests; `fixture.sql` is the minimal stand-in for the Supabase auth and storage schemas. It checks the SQL and the policies, not a real Supabase project.
- Added clean/build guard and a `typecheck` script; npm commands match the committed npm lockfile.
- README and CONTRIBUTING document migration order, admin bootstrap, OTP templates, PWA installation, and isolated test setup.
- Rollback-only synthetic SQL tests cover invite-only signup, channel/media permissions, profile-role protection, archive-source removal, the child-role settings, activity-feed visibility, ownership of shared items, and chat message roles.

## Security And Permissions

- A member cannot change their own role (migration 00033, and 00035 from release 0.1.2). Before that guard the own-profile update policy did not limit the `role` column, so any signed-in member could make themselves an administrator by writing to the database directly.
- The activity feed no longer leaks private items. Every action is logged with the item's title, a file name, or the first words of a message, and that log was readable by every member, including for private notes, private AI threads and restricted channels. From migration 00036 an event is visible to its author and to members who can open the item, judged by the item's own access rules.
- A shared note, document, to-do list or AI thread can no longer be taken over. A member could set themselves as owner and make the item private in one update; ownership now never changes from a member's session, and only the owner or an administrator changes sharing.
- Members can insert only their own user messages into an AI thread. Assistant replies are written by the server. A member could previously insert a message marked as the assistant's, or as another member's, which let them plant words in the model's own history.
- Revoking an invitation requires an administrator; the action previously checked only that someone was signed in.
- Vault documents are signed and previewed by document id under row-level security. The earlier helper signed any caller-supplied storage path for any signed-in member.
- Link previews are fetched through a guarded client that refuses private addresses (including after redirects and DNS rebinding) and bounds size and time; archive previews keep their host allowlist on every redirect hop.
- Requests for email login codes cannot create users; invites and verified codes still control access.
- API handlers add process-local rate limits; these are not a distributed production abuse-control system.
- Response headers add frame, content-type, referrer, permissions, transport, and content-security protections while retaining permissive inline/eval script allowances.
- Channel allowlists are enforced in application checks and database policies, with a caller-scoped helper to avoid recursive RLS.
- Attachment reads require object ownership, administrator rights, an accessible Human channel, or an owned/shared AI thread.
- Bootstrap identity configuration is withheld from client roles; signup triggers continue to validate invitations.
- Archive tables and archive media are administrator-only; removing an archive source is one database transaction. CLI tools require server secrets and must be treated as privileged operator tools.
- The service worker caches static assets rather than authenticated API responses or community pages.
- The child role defaults to one text model and no media generation; administrators can widen either, and the chat and image routes enforce the setting on the server.
- Shared/generated media remains community-wide; a channel allowlist is not a per-item privacy label for the shared gallery.
- This list does not assert that the application has no vulnerabilities, and it does not replace hosted-service and end-to-end security testing.
