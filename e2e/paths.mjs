// Shared locations for the local e2e suites (see docs/sdlc.md).
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const LOCAL_DIR = process.env.LOCAL_DIR || path.join(ROOT, '.local')
export const META_CALLS = path.join(LOCAL_DIR, 'meta-calls.jsonl')
export const RATES = path.join(LOCAL_DIR, 'rates.json')
export const SEED = path.join(LOCAL_DIR, 'seed.json')
export const SHOTS = path.join(LOCAL_DIR, 'screenshots') + path.sep
export const APP = process.env.APP_URL || 'http://localhost:3000'
export const SIM = process.env.SIM_URL || 'http://localhost:3200'
mkdirSync(SHOTS, { recursive: true })

// SQL against the local Supabase database container (psql inside Docker).
const CONTAINER = process.env.PG_CONTAINER || 'supabase_db_pj-shop-whatsapp-crm'
export const sql = (q) =>
  execFileSync('docker', ['exec', CONTAINER, 'psql', '-U', 'postgres', '-tA', '-F', '|', '-c', q], { encoding: 'utf8' }).trim()

// A fresh, made-up Indian mobile number per run (simulator keeps chat per number).
const RUN = String(Date.now()).slice(-6)
export const testPhone = (prefix) => `91${prefix}${RUN}`.slice(0, 12)

// Hour and weekday in India, where the alert schedule runs.
export const istNow = () => {
  const parts = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', weekday: 'short', timeZone: 'Asia/Kolkata' }).formatToParts(new Date())
  const get = (t) => parts.find((p) => p.type === t)?.value
  return { hour: Number(get('hour')), weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday')) }
}

// Make gold alerts due now: on, 9-variable template, earliest send hour
// (06:00 IST, the lowest the app allows), weekly day = today. Returns false
// before 06:00 IST, when no scheduled alert can be due.
export function prepareGoldAlerts() {
  const { hour, weekday } = istNow()
  sql(`insert into gold_rate_alert_settings (account_id, enabled, template_name, template_language, big_move_threshold, send_hour_ist, weekly_day)
       select id, true, 'gold_rate_alert', 'en', 100, 6, ${weekday} from accounts where name = 'owner'
       on conflict (account_id) do update set enabled = true, template_name = 'gold_rate_alert', template_language = 'en', big_move_threshold = 100, send_hour_ist = 6, weekly_day = ${weekday}`)
  return hour >= 6
}
