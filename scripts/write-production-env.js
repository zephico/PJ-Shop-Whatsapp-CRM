#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports -- plain Node CommonJS script run by Amplify */
/**
 * Amplify SSR often does not pass env vars to the Next.js runtime.
 * Next.js only inlines `process.env.VAR` when accessed statically
 * (not process.env[name]). Writing vars into `.env.production` before
 * `next build` bakes them into server bundles.
 */
const fs = require('fs')
const path = require('path')

const REQUIRED_VARS = [
  'NEXT_PUBLIC_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'NEXT_PUBLIC_SITE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'ENCRYPTION_KEY',
  'META_APP_SECRET',
  'GOLD_RATES_SUPABASE_URL',
  'GOLD_RATES_SUPABASE_ANON_KEY',
  'GOLD_RATES_TENANT_ID',
]

const missing = REQUIRED_VARS.filter((name) => !process.env[name]?.trim())
if (missing.length > 0) {
  console.error(
    '[write-production-env] Missing required env vars:',
    missing.join(', '),
  )
  console.error(
    'Set them in Amplify → Hosting → Environment variables, then redeploy.',
  )
  process.exit(1)
}

// Optional: written only when set. CRON_SECRET guards the scheduled
// endpoints (/api/gold-rates/alerts/cron, /api/automations/cron).
const OPTIONAL_VARS = [
  'CRON_SECRET',
  'AUTOMATION_CRON_SECRET',
  // Image-header templates: Meta Resumable Upload is app-scoped.
  'META_APP_ID',
  // Web push (mobile notifications). Feature stays off when unset.
  'NEXT_PUBLIC_VAPID_PUBLIC_KEY',
  'VAPID_PRIVATE_KEY',
  'VAPID_SUBJECT',
]

const envPath = path.join(process.cwd(), '.env.production')
const presentOptional = OPTIONAL_VARS.filter((name) => process.env[name]?.trim())
const lines = [...REQUIRED_VARS, ...presentOptional].map(
  (name) => `${name}=${process.env[name].trim()}`,
)
fs.writeFileSync(
  envPath,
  `# generated at amplify build — do not commit\n${lines.join('\n')}\n`,
)
console.log(
  '[write-production-env] Wrote',
  lines.length,
  'vars to .env.production',
)
