# WhatsApp architecture

How a WhatsApp message moves through the CRM, and where each feature lives. Read this before changing the bot, broadcasts or scheduled jobs.

## Stack

- **App:** Next.js 16 (App Router, Turbopack), hosted on AWS Amplify. No ORM: database access is the Supabase JS client (`@supabase/supabase-js`).
- **Database:** Supabase Postgres with row-level security per account. Schema lives in numbered SQL files in `supabase/migrations/` (001 onwards).
- **WhatsApp:** Meta Cloud API v21.0 called directly (`src/lib/whatsapp/meta-api.ts`), with no BSP in between. Access tokens are stored encrypted in `whatsapp_config` (`ENCRYPTION_KEY`).
- **Scheduler:** Supabase `pg_cron` + `pg_net` call the app's `/api/*/cron` routes with an `x-cron-secret` header (`scripts/schedule-cron.sql`).

## Inbound message path

`POST /api/whatsapp/webhook` (`src/app/api/whatsapp/webhook/route.ts`)

1. Verifies `X-Hub-Signature-256` against `META_APP_SECRET` (`src/lib/whatsapp/webhook-signature.ts`).
2. Routes by `phone_number_id` to the account that owns it.
3. Template status changes and delivery/read statuses are handled first (`handleTemplateWebhookChange`, `handleStatusUpdate`).
4. For a message: finds or creates the contact (`src/lib/contacts/dedupe.ts`) and conversation, skips a message ID it has already stored (Meta retries), and saves the message.
5. Then, in order:
   - customer acquisition: Click-to-WhatsApp `referral` and website enquiry text are parsed into `customer_acquisition` (`src/lib/whatsapp/customer-acquisition.ts`, `website-enquiry.ts`);
   - broadcast replies are flagged;
   - consent keywords (STOP, START, STOP ALERTS and the alert offer buttons) via `src/lib/marketing/whatsapp-consent.ts`;
   - the **bot** (`handlePhase1AutoReply`), unless human mode is on for the conversation or consent already answered;
   - visual flows (`dispatchInboundToFlows`) and automations (`runAutomationsForTrigger`) when the bot did not handle it;
   - Telegram notification to staff.

## The bot menu

The menu is **hard-coded** in `src/lib/whatsapp/phase1-auto-reply.ts`, not in the Flows or Automations tables (which is why those pages are empty).

- First message → language picker (English, हिंदी, ગુજરાતી) → main menu: Browse Jewellery, Get Custom Made, Today's Rate, Talk to Executive. Returning customers get "welcome back" and the menu.
- Copy for each language is in the `*Copy` functions at the top of the file; button IDs are the `*_BUTTON_IDS` constants.
- Custom requests are stored in `custom_jewellery_requests`; executive handoff sets the conversation to need a human.
- Birthday capture writes `contact_special_dates`.
- Contact state (language, menu step) is on `contacts`; preferences go to `contact_preferences` / `contact_jewellery_preferences`.

## Gold and silver rates

One source: `getLatestGoldRates()` in `src/lib/whatsapp/external-gold-rates.ts` reads the storefront rate API (`GOLD_RATES_*` env vars, cached 60 s). It feeds Today's Rate in the bot, the rate-alert job (`src/lib/gold-alerts/`) and the consent offer.

## Templates and broadcasts

- Templates: `/api/whatsapp/templates` (list), `/submit` (create at Meta), `/sync` (pull status from Meta) into `message_templates`. Status changes also arrive by webhook.
- Broadcasts: `/api/whatsapp/broadcast` sends to an audience (tags, segments via the `filter_contacts_by_segment` RPC), only to opted-in contacts for marketing templates, honouring the monthly limit in `marketing_message_log`. Per-recipient status is in `broadcast_recipients`, updated by the status webhook.

## Scheduled jobs

| Route | What it does |
| --- | --- |
| `/api/gold-rates/alerts/cron` | Gold rate alerts (weekly, daily, big moves), at most one per contact per IST day |
| `/api/automations/cron` | Delayed automation steps |
| `/api/flows/cron` | Flow timeouts and waits |

Each checks `CRON_SECRET` (or `AUTOMATION_CRON_SECRET`), and is safe to run twice.

## Main tables

`accounts`, `profiles`, `whatsapp_config`, `contacts`, `conversations`, `messages`, `tags`/`contact_tags`, `custom_fields`/`contact_custom_values`, `contact_consent_events`, `marketing_message_log`, `customer_acquisition`, `pipelines`/`pipeline_stages`/`deals`, `message_templates`, `broadcasts`/`broadcast_recipients`, `purchases`/`purchase_summary`, `gold_rate_subscriptions`/`gold_rate_alert_settings`/`gold_rate_alert_runs`, `custom_jewellery_requests`, `flows`/`flow_runs`, `automations`.

## Testing without Meta

See [sdlc.md](sdlc.md): the local kit fakes the Cloud API and the rate API, and a simulator sends signed webhooks.
