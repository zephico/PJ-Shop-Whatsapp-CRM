# How we build, test and release

Code moves feature branch → `dev` (staging) → `prod` (live). Every step is gated by CI, database changes ship as migrations applied by a workflow, and nothing is ever tested against the production WhatsApp number or database.

## Environments

| | Local | Staging | Production |
| --- | --- | --- | --- |
| Git branch | any | `dev` | `prod` |
| Hosting | your machine | Amplify app, branch `dev` | Amplify app, branch `prod` |
| Supabase | Docker (`npm run local:db`) | its own Supabase project | production Supabase project |
| WhatsApp | simulator on http://localhost:3200, calls to Meta are faked | Meta **test** number on its own test app | live business number |
| Gold rates | fixed test values | storefront rate API | storefront rate API |
| Migrations | applied by `supabase start` / `db reset` | `migrate-staging` workflow (to add) | `migrate-prod.yml` on push to `prod` |

Staging and production are two branches of **the same Amplify app**: Amplify lets each branch override environment variables, so `dev` points at the staging Supabase project and the test WhatsApp app while `prod` keeps the live values. Staging must never hold the production number's ID, token or app secret.

## Working locally

Needs Node 22 and Docker Desktop. Nothing here reads `.env`, so a local run cannot reach a real database or send a real WhatsApp message.

```bash
npm ci
npm run local:db       # start Supabase in Docker (first run downloads images)
npm run local:seed     # test shop: owner@pj.local / agent@pj.local, password Test@12345
npm run local:dev      # CRM on http://localhost:3000, WhatsApp and rates mocked
node tools/local/run.mjs sim   # second terminal, only if you have the local-only simulator
```

- Chat as a customer in the simulator; its messages reach the CRM's real webhook, signed like Meta's. Use a new phone number for each fresh test.
- Everything the CRM sends to WhatsApp is written to `.local/meta-calls.jsonl` and shown in the simulator.
- Change test gold rates in `.local/rates.json` (cached by the app for 60 seconds).
- `npm run local:db:reset` wipes the local database, re-runs every migration and reseeds.
- Studio (database browser): http://127.0.0.1:54323.

## Tests

| Command | What it checks | Needs |
| --- | --- | --- |
| `npm test` | Unit tests (Vitest) | nothing |
| `npm run test:db` | Every migration on an empty Postgres, the newest two run twice, row-level security and segments | nothing |
| `npm run test:e2e:api` | Webhooks, consent, CSV import, segments, broadcasts and monthly limit, gold alert job, over HTTP | local stack running |
| `npm run test:e2e:browser` | Simulator flows, older features and every page, the requirements checklist, in headless Chromium | local stack running |
| `npm run test:e2e` | Seed, then both of the above | local stack running |

Gold alerts are only due from 06:00 IST, so between 00:00 and 06:00 IST the alert delivery checks report as skipped.

## Branches and pull requests

1. Branch from `dev`: `feat/<name>`, `fix/<name>` or `chore/<name>`.
2. Open a pull request into `dev`. CI runs `check` (lint, typecheck, unit tests, build), `db` and `e2e`. All three must pass and one person must review.
3. Merging into `dev` deploys staging. Test there with the Meta test number.
4. Release: pull request `dev` → `prod`, reviewed by a second person. Merging applies migrations (`migrate-prod.yml`) and deploys production.
5. Hotfix: branch from `prod`, pull request into `prod`, then merge `prod` back into `dev` the same day.

## Database changes

- One new file per change in `supabase/migrations/`, numbered after the last one. Never edit a migration that has reached `dev`.
- Write migrations so the code already live keeps working: add columns and tables first, remove old ones in a later release ("expand, then contract").
- Make them safe to run twice (`IF NOT EXISTS`, `CREATE OR REPLACE`); `npm run test:db` checks this for the newest two.
- Production applies them on push to `prod` and records them in `supabase_migrations.schema_migrations`.

## Release checklist

- [ ] CI green on the `dev` → `prod` pull request
- [ ] Feature tested on staging with the Meta test number
- [ ] New WhatsApp templates approved by Meta (approval can take days: submit when the work starts)
- [ ] New environment variables added to the Amplify `prod` branch
- [ ] Migrations reviewed: only additive changes, or a two-step plan
- [ ] After deploy: a staff phone runs the changed flow on the live number

## Secrets

| Where | Name | Used for |
| --- | --- | --- |
| GitHub environment `production` | `PROD_SUPABASE_DB_URL` | `migrate-prod.yml` |
| GitHub environment `staging` | `STAGING_SUPABASE_DB_URL` | staging migrations |
| Amplify, per branch | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `ENCRYPTION_KEY`, `META_APP_SECRET`, `NEXT_PUBLIC_SITE_URL`, `GOLD_RATES_*`, `CRON_SECRET` | the app |
| Supabase SQL (`scripts/schedule-cron.sql`) | app URL and `CRON_SECRET` | scheduled jobs |

Secrets live only in Amplify and GitHub. `.env` is for a developer's own use and is never committed.
