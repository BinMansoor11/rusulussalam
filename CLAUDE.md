@AGENTS.md
@.codex/project-rules.md

# Project notes

A private Dawah chat app. Visitors ask questions about Islam, an admin assigns an approved volunteer, and they chat in real time. The UI name is "Purpose of Life"; the README says "Human Connection"; the repo is `rusul-us-salam`.

Stack: Next.js 16 (App Router), React 19, Tailwind 4, Supabase (Auth, Postgres, Realtime), Vercel.

## Layout

- `src/app/` - pages and server actions (`auth/`, `dashboard/{admin,volunteer,conversations}/`, `ui/`)
- `src/lib/` - auth, conversation parsing, language preference, Supabase clients
- `src/proxy.ts` - refreshes the session and protects `/dashboard`
- `supabase/migrations/` - schema and RPC functions; the app reads and writes through these RPCs
- `supabase/tests/` - integration and browser tests
- `docs/staging.md`, `supabase/operations/README.md` - runbooks

## Rules to keep in mind

- Roles: `visitor`, `volunteer`, `admin`. Users see each other's public ID only, never email.
- Interface language is `en` or `ur` (Urdu is right-to-left). Conversation language is `en`, `ur`, `ar`, `ps` or `sd`.
- Add a new migration file for database changes; do not edit old ones.
- Never put a service-role or secret key in the app or in a `NEXT_PUBLIC_` variable.
- Tests run only against a disposable local Supabase stack (they delete data). See `supabase/README.md`.
- Ask before any remote action (`supabase link` / `db push`, `vercel`).
