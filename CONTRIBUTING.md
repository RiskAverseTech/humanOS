# Contributing to HumanOS

Thanks for your interest in contributing to HumanOS.

## Before You Start

- Search existing issues before opening a new one
- For security issues, use the private process in `SECURITY.md`
- Keep changes focused and scoped (avoid unrelated cleanup in the same PR)

## Ways to Contribute

- Bug fixes
- Documentation improvements
- Accessibility improvements
- Tests and reliability improvements
- Feature proposals (open an issue first for larger changes)

## Development Setup

1. Fork the repo
2. Clone your fork
3. Copy env file:

```bash
cp .env.example .env.local
```

4. Configure a disposable Supabase project and optional provider keys
5. Follow README database setup, including all migrations and explicit admin bootstrap
6. Start dev server:

```bash
npm ci
npm run dev
```

## Pull Request Guidelines

Use Node.js 22.13 or newer. Never use production databases or real community
exports as test fixtures. Run `npm run lint`, `npm run typecheck`, and
`npm run build` before requesting review. Test Auth, Storage, Realtime, and PWA
flows against a separate Supabase project.

Do not edit or renumber deployed migrations. Append forward migrations and run
`supabase/tests/release_access.sql` with `psql -v ON_ERROR_STOP=1` as a database owner
against an isolated database after applying the migrations. This is plain SQL,
not pgTAP; all synthetic fixtures roll back. Keep environment files and real
archive exports out of Git.

The shortcut for all of that is `supabase/tests/run.sh`: it creates a throwaway local
PostgreSQL cluster, loads `supabase/tests/fixture.sql` (a minimal stand-in for the Supabase
auth and storage schemas), applies every migration in order, runs each test file, and
removes the cluster. Add a test file next to `access_00034.sql` when a migration changes
who may do what.

- Use clear PR titles and descriptions
- Explain user-facing behavior changes
- Include screenshots/video for UI changes when possible (using non-sensitive demo data)
- Note any migration or env var changes explicitly

## Code Style

- TypeScript / Next.js app router
- Prefer small, readable patches
- Match existing conventions in the repo

## AI-Assisted Contributions

AI-assisted contributions are welcome. If AI tools were used, please review outputs carefully and ensure the final PR is accurate and safe to merge.
