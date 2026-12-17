// Local WhatsApp simulator: a phone-like chat UI that talks to the CRM's real
// webhook (signed like Meta) and shows what the CRM sends back (captured by
// the fetch mock in tools/local/mock-fetch.mjs). Nothing goes to Meta.
// Start it with: npm run local:sim
import http from 'node:http'
import crypto from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync, existsSync } from 'node:fs'
const DIR = path.dirname(fileURLToPath(import.meta.url))
const LOCAL_DIR = process.env.LOCAL_DIR || path.resolve(DIR, '../../.local')
const LOG = path.join(LOCAL_DIR, 'meta-calls.jsonl')
const APP = process.env.APP_URL || 'http://localhost:3000'
const SECRET = process.env.META_APP_SECRET
const PNID = process.env.SIM_PHONE_NUMBER_ID || 'PNID_LOCAL'
if (!SECRET) { console.error('META_APP_SECRET missing: start the simulator with npm run local:sim'); process.exit(1) }
const inbound = [] // { phone, at, kind, text }
let seq = 0

function outgoing(phone) {
  if (!existsSync(LOG)) return []
  return readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
    .filter((c) => c.method === 'POST' && c.url.endsWith('/messages') && String(c.body?.to ?? '').replace(/\D/g, '').endsWith(phone.slice(-10)))
    .map((c) => ({ at: c.at, dir: 'out', body: c.body }))
}

async function sendToCrm(phone, name, message) {
  const payload = { object: 'whatsapp_business_account', entry: [{ id: 'WABA', changes: [{ field: 'messages', value: {
    messaging_product: 'whatsapp', metadata: { display_phone_number: '15556477979', phone_number_id: PNID },
    contacts: [{ profile: { name }, wa_id: phone }],
    messages: [{ from: phone, id: `wamid.SIM${Date.now()}${++seq}`, timestamp: String(Math.floor(Date.now() / 1000)), ...message }],
  } }] }] }
  const raw = JSON.stringify(payload)
  const sig = 'sha256=' + crypto.createHmac('sha256', SECRET).update(raw).digest('hex')
  const r = await fetch(APP + '/api/whatsapp/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig }, body: raw })
  return r.status
}

const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)) }
const readBody = (req) => new Promise((ok) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => ok(b ? JSON.parse(b) : {})) })

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x')
  if (u.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(readFileSync(path.join(DIR, 'index.html'))) }
  if (u.pathname === '/api/chat') {
    const phone = (u.searchParams.get('phone') || '').replace(/\D/g, '')
    const items = [...inbound.filter((m) => m.phone === phone).map((m) => ({ ...m, dir: 'in' })), ...outgoing(phone)].sort((a, b) => a.at.localeCompare(b.at))
    return json(res, 200, { items })
  }
  if (u.pathname === '/api/send' && req.method === 'POST') {
    const { phone, name, kind, text, id } = await readBody(req)
    const p = String(phone).replace(/\D/g, '')
    let message
    if (kind === 'text') message = { type: 'text', text: { body: text } }
    else if (kind === 'button_reply') message = { type: 'interactive', interactive: { type: 'button_reply', button_reply: { id, title: text } } }
    else if (kind === 'list_reply') message = { type: 'interactive', interactive: { type: 'list_reply', list_reply: { id, title: text } } }
    else if (kind === 'template_button') message = { type: 'button', button: { text, payload: text } }
    inbound.push({ phone: p, at: new Date().toISOString(), kind, text })
    const status = await sendToCrm(p, name || 'Simulator', message)
    return json(res, 200, { status })
  }
  if (u.pathname === '/api/run-gold-alerts' && req.method === 'POST') {
    const r = await fetch(APP + '/api/gold-rates/alerts/cron', { headers: { 'x-cron-secret': process.env.CRON_SECRET } })
    return json(res, 200, { status: r.status, result: await r.json().catch(() => null) })
  }
  if (u.pathname === '/api/clear' && req.method === 'POST') { inbound.length = 0; return json(res, 200, { ok: true }) }
  res.writeHead(404); res.end()
}).listen(3200, '127.0.0.1', () => console.log('WhatsApp simulator on http://localhost:3200'))
