#!/usr/bin/env node
// Runs a command against the LOCAL stack only: Supabase in Docker
// (`supabase start`), mocked WhatsApp and mocked gold rates. It never reads
// .env, so a local run cannot reach a real database or the production
// WhatsApp number.
//
//   node tools/local/run.mjs dev     CRM on http://localhost:3000 (mocked)
//   node tools/local/run.mjs start   same, from a production build
//   node tools/local/run.mjs sim     WhatsApp simulator on http://localhost:3200
//   node tools/local/run.mjs seed    reset the local test accounts and data
//   node tools/local/run.mjs -- <cmd ...>   any command with the local env
import { execFileSync, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const MOCK = path.join(ROOT, 'tools/local/mock-fetch.mjs')

// Prefer the CLI installed by `npm ci`: CI has no global `supabase` command.
const PROJECT_CLI = path.join(ROOT, 'node_modules/.bin/supabase')
const SUPABASE = process.env.SUPABASE_BIN || (existsSync(PROJECT_CLI) ? PROJECT_CLI : 'supabase')

function supabaseStatus() {
  try {
    const out = execFileSync(SUPABASE, ['status', '-o', 'json'], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    return JSON.parse(out.slice(out.indexOf('{')))
  } catch {
    console.error('Local Supabase is not running. Start Docker, then run: npx supabase start')
    process.exit(1)
  }
}

const s = supabaseStatus()
export const localEnv = {
  NEXT_PUBLIC_SUPABASE_URL: s.API_URL,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: s.ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: s.SERVICE_ROLE_KEY,
  DATABASE_URL: s.DB_URL,
  NEXT_PUBLIC_SITE_URL: 'http://localhost:3000',
  // Test-only values: they protect nothing real.
  ENCRYPTION_KEY: '0'.repeat(63) + '1',
  META_APP_SECRET: 'local-meta-app-secret',
  CRON_SECRET: 'local-cron-secret',
  AUTOMATION_CRON_SECRET: 'local-cron-secret',
  GOLD_RATES_SUPABASE_URL: 'http://gold-rates.mock',
  GOLD_RATES_SUPABASE_ANON_KEY: 'mock',
  GOLD_RATES_TENANT_ID: 'mock',
  // The simulator posts webhooks as this phone number id; the seed
  // registers it for the test shop. It is not a real WhatsApp number.
  SIM_PHONE_NUMBER_ID: 'PNID_LOCAL',
  NEXT_TELEMETRY_DISABLED: '1',
}

const [mode, ...rest] = process.argv.slice(2)
const commands = {
  dev: ['npx', ['next', 'dev', '-p', '3000']],
  start: ['npx', ['next', 'start', '-p', '3000']],
  sim: ['node', [path.join(ROOT, 'tools/wa-simulator/server.mjs')]],
  seed: ['node', [path.join(ROOT, 'tools/local/seed.mjs')]],
}
const [cmd, args] = mode === '--' ? [rest[0], rest.slice(1)] : commands[mode] ?? []
if (!cmd) {
  console.error('usage: node tools/local/run.mjs dev|start|sim|seed|-- <command>')
  process.exit(2)
}
const env = { ...process.env, ...localEnv }
if (mode === 'dev' || mode === 'start') {
  env.NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ''} --import ${MOCK}`.trim()
}
const child = spawn(cmd, args, { cwd: ROOT, env, stdio: 'inherit' })
child.on('exit', (code) => process.exit(code ?? 1))
