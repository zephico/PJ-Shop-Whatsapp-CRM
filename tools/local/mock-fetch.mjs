// Preloaded into the Next.js server for local runs and CI
// (NODE_OPTIONS="--import ./tools/local/mock-fetch.mjs"). It fakes the
// WhatsApp Cloud API (graph.facebook.com) and the gold-rate feed so a local
// run never contacts Meta or the storefront. Every WhatsApp call is
// appended to .local/meta-calls.jsonl, which the simulator and the e2e
// tests read.
import { appendFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { mockCatalogue } from './mock-catalogue.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const LOCAL_DIR = process.env.LOCAL_DIR || path.join(ROOT, '.local')
const LOG = path.join(LOCAL_DIR, 'meta-calls.jsonl')
const RATES = path.join(LOCAL_DIR, 'rates.json')
const DEFAULT_RATES = { g24: 7745, g22: 7100, g18: 5810, g14: 4520, g10: 3230, g9: 2900, ag: 95, ag925: 88 }
mkdirSync(LOCAL_DIR, { recursive: true })

const real = globalThis.fetch
let n = 0
globalThis.fetch = async function (input, init = {}) {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (url.startsWith('https://graph.facebook.com/')) {
    let body = init.body
    try { body = JSON.parse(body) } catch { /* not JSON (e.g. media upload) */ }
    appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), method: init.method || 'GET', url, body }) + '\n')
    const json = (init.method || 'GET') === 'POST' && url.endsWith('/messages')
      ? { messaging_product: 'whatsapp', contacts: [{ wa_id: body?.to }], messages: [{ id: `wamid.MOCK${Date.now()}${++n}` }] }
      : { data: [], success: true }
    return new Response(JSON.stringify(json), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  if (url.startsWith('http://gold-rates.mock/rest/v1/storefront_')) {
    const catalogue = url.includes('/storefront_metal_rates') ? null : mockCatalogue(url, init)
    if (catalogue) return catalogue
  }
  if (url.startsWith('http://gold-rates.mock/')) {
    const r = { ...DEFAULT_RATES, ...(existsSync(RATES) ? JSON.parse(readFileSync(RATES, 'utf8')) : {}) }
    const now = new Date().toISOString()
    const row = (metal, purity_label, rate_per_gram) => ({ metal, purity_label, rate_per_gram, gst_percent: 3, updated_at: now })
    const rows = [
      row('gold', '24K', r.g24), row('gold', '22K', r.g22), row('gold', '18K', r.g18),
      // Label variant on purpose: the app must normalise "14 KT" to 14K.
      row('gold', '14 KT', r.g14), row('gold', '10K', r.g10), row('gold', '9K', r.g9),
      row('silver', '999', r.ag), row('silver', '925', r.ag925),
    ]
    return new Response(JSON.stringify(rows), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  return real(input, init)
}
console.log('[mock-fetch] WhatsApp and gold-rate APIs are mocked; log:', LOG)
