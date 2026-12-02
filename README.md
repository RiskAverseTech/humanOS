# HumanOS

An open-source, invite-only community workspace built with Next.js and Supabase.

## Release Status

This is a release candidate (2.0.0-rc.2). Use it with a test Supabase project, not
with data you need to keep: the migration files new in version 2 (00015-00031,
00033 and 00034) may still change before 2.0.0. The stable release is 0.1.3 on the `main` branch. Version 2 is not a
security-certified production release. See [CHANGES.md](CHANGES.md) for what
changed since 0.1.x. The administrator is
configured through `private.installation_settings` (migration 00032); no
administrator identity ships with the code. Do not expose Auth during migration.
It runs on Next.js 16 and React 19, and `npm audit` reported no known advisories
on December 1, 2026. The signed-in screens and the server routes added in this
version have been compiled, linted and covered by database tests, but not yet
exercised against a real Supabase project or a live model provider.

## Features

- Human Chat channels with replies and jump-to-message, edits, reactions, forwarding, images, MP3 attachments, pins, archives, and membership allowlists.
- Shared or private AI chat with OpenAI, Anthropic, and xAI models, attachments, image prompts, and optional child-role safety instructions.
- Media Center for image generation and editing, xAI video generation, a meme library, and sharing to chat.
- Rich-text notes with tags, metadata, wiki links, file storage, and shared task lists.
- Workspace search, unread indicators, activity history, and presence.
- Profile cards, avatar choices, themes, configurable platform name, and navigation order.
- Admin-only Discord archive import, dry-run previews, archive browsing, and continuation posts.
- Installable PWA with a static offline screen, foreground app badges where supported, and last-page restoration.

## Local Setup

1. Use Node.js 22.13 or newer and run `npm ci`.
2. Create `.env.local` from `.env.example` and configure a separate Supabase project.
3. Apply database migrations below, then configure the bootstrap administrator.
4. Configure Supabase Auth URLs, email templates, and SMTP before inviting members.
5. Run `npm run dev` and open [localhost:3000](http://localhost:3000).

Provider keys are optional, but selecting an unconfigured provider returns an
error. The default chat model uses xAI. `NEXT_PUBLIC_*` variables are browser-visible;
the service-role key and AI provider keys must remain server-only.

## Database Setup

Use a fresh Supabase project for first installation. Apply each SQL file in
`supabase/migrations` in numeric order using the Supabase SQL Editor or your
existing tracked migration workflow. Stop on the first error. Do not create an
`exec_sql` RPC endpoint; the old helper that assumed one has been removed.

For an existing 0.1.x installation, back up the database and apply only
00015-00036 after its existing 00001-00014. Releases 0.1.1, 0.1.2 and 0.1.3 each
shipped one of these early (00032, 00035, 00036): skip the ones you have and apply
the rest in numeric order. Never replay the
initial schema over a live database.

Keep authentication unavailable until every migration and bootstrap step is
complete. Migration 00032 removes the implicit legacy admin identity. Configure
your own administrator using trusted SQL, replacing the synthetic example:

```sql
insert into private.installation_settings (singleton, bootstrap_admin_email)
values (true, 'admin@example.invalid')
on conflict (singleton) do update
set bootstrap_admin_email = excluded.bootstrap_admin_email;
```

Use a lowercase email you control, then create that user in Supabase's Auth
dashboard with a trusted invitation. Login code requests use
`shouldCreateUser: false`, so they do not create the initial account. Once signed
in, use Settings to invite members. Do not enable anonymous sign-in. Changing
the login form's email does not bypass membership or OTP verification.

On projects without automatic Data API table grants, grant the application roles
appropriate privileges on its tables; keep RLS enabled. The app expects
authenticated CRUD subject to policies and server-only service-role access.
Do not expose the `private` schema through the Data API. Enable Postgres Changes
for `human_chat_messages` and `chat_messages` in Supabase Realtime; polling is a
fallback, not a substitute for testing Realtime configuration.

## Migrations

| Sequence | Purpose |
| --- | --- |
| 00001-00004 | Initial schema, RLS, private storage, invite-only signup |
| 00005-00008 | Chat locks, billing estimates, tasks, Human Chat, theme and notifications |
| 00009-00014 | Activity, shared editing and sender identity, timezone, reactions, replies, channel archives |
| 00015 | Platform display name |
| 00016 | Per-user navigation order |
| 00017 | AI thread archives |
| 00018-00019 | Human channel and AI thread pins |
| 00020 | Human channel membership allowlists |
| 00021-00022 | Message edits and AI image attachments |
| 00023-00025 | Weather/time bots and timer controls |
| 00026 | Meme image library |
| 00027 | Admin archive schema and private archive-media storage |
| 00028 | Channel/message/reaction/storage permission tightening |
| 00029-00030 | Archive continuation posts and stored images |
| 00031 | Profile cards |
| 00032 | Presence forward port, media MIME support, explicit admin bootstrap |
| 00033 | Nonrecursive channel access, attachment permissions, profile-role protection |
| 00034 | Profile background colour, atomic archive-source removal, child-role defaults, Claude price defaults |
| 00035 | Profile role guard on its own (released in 0.1.2; repeats part of 00033 safely) |
| 00036 | Activity feed limited to what each member can open; shared items cannot be taken over; members insert only their own user messages (released in 0.1.3) |

The exact ordered files are in [CHANGES.md](CHANGES.md). No migration ships member
records or archive data; bucket definitions and generic defaults are configuration.

## Auth And Phone Installation

Set the Supabase Auth Site URL to your origin and allow its callback URLs
(`/auth/callback`, `/auth/confirm`, and `/invite` as required by your templates).
Configure custom SMTP and review provider rate limits. The Magic Link email
template must display `{{ .Token }}` for code login, for example:

```html
<p>Your HumanOS login code: <strong>{{ .Token }}</strong></p>
```

The app accepts complete numeric codes from 6 to 10 digits. Never publish real codes.
On iPhone, open the site in Safari, open Share, scroll down, and choose Add to Home
Screen. Open the new icon and enter the emailed code there. A link opened in Gmail
may sign into a browser instead of the separately installed PWA. On Android or
desktop, use the browser's install option where available.

Installation does not grant access. Outsiders may fetch the login page, manifest,
icons, and public source, but membership is controlled by Auth, server checks, and
RLS. Only static assets are cached; community data is not an offline archive.
Foreground badges are not background push notifications. Incoming iOS share-sheet
targets are not implemented; a native Share Extension is separate work.

## Roles And Security

- Admin: invitations, member roles, platform settings, archive imports and access.
- Adult member (`partner` in the database): collaboration according to sharing and channel membership.
- Child: server-added age-appropriate AI instructions; no user administration.

By default the child role gets one text model (Claude) and no image or video
generation. An administrator can widen either in Settings, under
Child Accounts; the chat and image routes read that setting on the server and
enforce it. Prompts do not guarantee child-safe output. Review provider moderation
before enabling accounts for minors or widening access. Direct database image-write
policies remain narrower than the service-role media API.

This is a single-community app, not tenant-isolated SaaS. Shared notes, shared AI
threads, and generated media are visible to community members. The activity feed
shows a member only events about items they can open themselves; before migration
00036 it showed every member the titles of private items too. Any member can edit
or delete a shared item, but only its owner can change who owns it or whether it is
shared. Channel allowlists
do not make a separately shared gallery item private. Rate limits are process-local;
production abuse protection needs a distributed limiter or gateway. CSP still
permits inline/eval scripts and remote media. Review server-side URL fetching,
moderation, costs, and dependency advisories before launch.
See [SECURITY.md](SECURITY.md) for private vulnerability reporting.

## Archive Tools

Only import exports you have permission to process and keep them outside Git. CLI
tools use server credentials and load `.env` by default; set
`DOTENV_CONFIG_PATH=.env.local` to use the Next.js local configuration.

```bash
DOTENV_CONFIG_PATH=.env.local npx tsx scripts/archive-import.ts /path/to/synthetic-export.json "Demo archive" dry
```

`ARCHIVE_IMPORT_ADMIN_USER_ID` identifies an existing administrator. Replace `dry`
with `import` only after inspecting the preview. The export CLI prints sensitive
archive data to stdout; never attach real output to public issues or CI logs.

## Verification And Deployment

Run `npm run lint`, `npm run typecheck`, and `npm run build`. Stop development before
building because both write `.next`. Use `npm run start` for the production build.
Run `supabase/tests/run.sh` to apply every migration to a throwaway local PostgreSQL
and run the rollback-only access tests (needs `initdb`, `pg_ctl` and `psql`); see CONTRIBUTING. Test Auth email,
Storage, Realtime, and phone flows against a separate Supabase project; compilation
and local SQL tests cannot verify these hosted services.

For Vercel, import your own repo, configure environment variables, apply forward
migrations, configure production Auth URLs/SMTP, then deploy. No hosted deployment,
credentials, or paid account IDs are included in the runtime source.

## Maintainer And License

Maintained by [Risk Averse Tech](https://www.riskaversetechnology.company/), with
custom setup and integration support available. Developed with AI-assisted
engineering support. MIT; see [LICENSE](LICENSE).
