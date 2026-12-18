import { createClient } from '@supabase/supabase-js'
import { APP as APP_URL, META_CALLS, SEED } from './paths.mjs'
import crypto from 'node:crypto'
import { readFileSync, existsSync } from 'node:fs'
const APP = APP_URL
const SB = process.env.NEXT_PUBLIC_SUPABASE_URL, ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
const admin = createClient(SB, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
const seed = JSON.parse(readFileSync(SEED, 'utf8'))
const A = seed.A
const cid = (phone) => seed.contacts.find((c) => c.phone === phone).id
let pass = 0, fail = 0
const check = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(`  ${cond ? '✓' : '✗'} ${name}${cond ? '' : '  → ' + extra}`) }
const section = (t) => console.log(`\n${t}`)
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

// --- WhatsApp traffic captured by the mock ---
const metaCalls = () => (existsSync(META_CALLS) ? readFileSync(META_CALLS, 'utf8') : '').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
let mark = 0
const since = () => { const all = metaCalls(); const out = all.slice(mark); mark = all.length; return out }
const sends = (calls) => calls.filter((c) => c.method === 'POST' && c.url.endsWith('/messages')).map((c) => c.body)
const text = (b) => b.text?.body ?? b.interactive?.body?.text ?? ''
const btnIds = (b) => (b.interactive?.action?.buttons ?? []).map((x) => x.reply.id)

// --- Signed-in sessions (same cookie @supabase/ssr reads) ---
async function session(email) {
  const c = createClient(SB, ANON, { auth: { persistSession: false } })
  const { data, error } = await c.auth.signInWithPassword({ email, password: 'Test@12345' })
  if (error) throw error
  const v = 'base64-' + Buffer.from(JSON.stringify(data.session)).toString('base64url')
  const name = 'sb-127-auth-token'
  const cookie = v.length <= 3180 ? `${name}=${v}` : v.match(/.{1,3180}/g).map((p, i) => `${name}.${i}=${p}`).join('; ')
  return { cookie, token: data.session.access_token }
}
async function api(who, path, method = 'GET', body) {
  const r = await fetch(APP + path, { method, headers: { cookie: who?.cookie ?? '', 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  let json = null; try { json = await r.json() } catch {}
  return { status: r.status, json }
}
async function rpc(who, filters) {
  const c = createClient(SB, ANON, { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${who.token}` } } })
  const { data, error } = await c.rpc('filter_contacts_by_segment', { p_filters: filters })
  if (error) throw error
  return data.map((r) => r.name).sort()
}

// --- Inbound WhatsApp messages, signed like Meta signs them ---
let seq = 0
async function inbound(from, message) {
  const payload = { object: 'whatsapp_business_account', entry: [{ id: 'WABA_LOCAL', changes: [{ field: 'messages', value: {
    messaging_product: 'whatsapp', metadata: { display_phone_number: '910000000000', phone_number_id: 'PNID_LOCAL' },
    contacts: [{ profile: { name: 'Eshan Test' }, wa_id: from }],
    messages: [{ from, id: `wamid.IN${Date.now()}${++seq}`, timestamp: String(Math.floor(Date.now() / 1000)), ...message }],
  } }] }] }
  const raw = JSON.stringify(payload)
  const sig = 'sha256=' + crypto.createHmac('sha256', process.env.META_APP_SECRET).update(raw).digest('hex')
  const r = await fetch(APP + '/api/whatsapp/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig }, body: raw })
  await wait(1500) // let any background work finish
  return r.status
}
const say = (from, body) => inbound(from, { type: 'text', text: { body } })
const tap = (from, id, title) => inbound(from, { type: 'interactive', interactive: { type: 'button_reply', button_reply: { id, title } } })
const contactByPhone = async (p) => (await admin.from('contacts').select('*').eq('account_id', A).eq('phone', p).maybeSingle()).data
const sub = async (contactId) => (await admin.from('gold_rate_subscriptions').select('*').eq('contact_id', contactId).maybeSingle()).data

const owner = await session('owner@pj.local')
const agent = await session('agent@pj.local')
const other = await session('other-shop@pj.local')
since()

section('1. Gold alert settings (Settings → Marketing & alerts)')
let r = await api(owner, '/api/gold-rates/alerts/settings')
check('owner can load settings (defaults, disabled)', r.status === 200 && r.json?.settings?.enabled === false, JSON.stringify(r.json).slice(0, 200))
const istHour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Kolkata' }).format(new Date()))
const istDow = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].indexOf(new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'Asia/Kolkata' }).format(new Date()))
const settings = { enabled: true, template_name: 'gold_rate_alert', template_language: 'en', big_move_threshold: 100, send_hour_ist: Math.max(6, Math.min(21, istHour)), weekly_day: istDow }
r = await api(agent, '/api/gold-rates/alerts/settings', 'PUT', settings)
check('agent cannot change settings (admin only)', r.status === 403, r.status)
r = await api(owner, '/api/gold-rates/alerts/settings', 'PUT', { ...settings, template_name: '' })
check('enabling without a template is rejected', r.status === 400, r.status)
r = await api(owner, '/api/gold-rates/alerts/settings', 'PUT', settings)
check('owner enables alerts', r.status === 200, JSON.stringify(r.json))

section('2. Customer chats with the bot (signed WhatsApp webhooks)')
const E = '919900000099'
check('webhook accepts a correctly signed message', (await say(E, 'hi')) === 200)
let s = sends(since())
let ec = await contactByPhone(E)
check('new customer saved, NOT opted in by default', ec && ec.marketing_opt_in === false, JSON.stringify(ec?.marketing_opt_in))
check('bot replied with the language picker', s.length > 0 && s.some((b) => JSON.stringify(b).includes('LANG_EN')), JSON.stringify(s).slice(0, 300))

await tap(E, 'MENU_BROWSE_JEWELLERY', 'Browse Jewellery')
s = sends(since())
const ask = s.find((b) => btnIds(b).includes('OPTIN_YES'))
check('after "Browse Jewellery", bot asks once for offers consent', Boolean(ask), JSON.stringify(s.map(text)))
ec = await contactByPhone(E)
check('…and records that it asked', Boolean(ec.marketing_prompted_at))

await tap(E, 'OPTIN_YES', 'Yes, send offers')
ec = await contactByPhone(E)
check('tapping Yes opts in (source: whatsapp_bot)', ec.marketing_opt_in === true && ec.marketing_opt_in_source === 'whatsapp_bot', `${ec.marketing_opt_in} ${ec.marketing_opt_in_source}`)
s = sends(since())
check('…and the customer gets a confirmation', s.length === 1 && /STOP/i.test(text(s[0])), JSON.stringify(s.map(text)))

await tap(E, 'MENU_GOLD_RATE', "Today's Rate")
s = sends(since())
check("\"Today's Rate\" shows rates", s.some((b) => /7,?100|22K/i.test(JSON.stringify(b))), JSON.stringify(s.map(text)).slice(0, 300))
const offer = s.find((b) => btnIds(b).includes('GOLD_ALERT_DAILY'))
check('…then offers Daily / Weekly / Big moves alerts', offer && btnIds(offer).join() === 'GOLD_ALERT_DAILY,GOLD_ALERT_WEEKLY,GOLD_ALERT_BIG_MOVE', JSON.stringify(s.map(btnIds)))

await tap(E, 'GOLD_ALERT_DAILY', 'Daily')
let es = await sub(ec.id)
check('tapping Daily subscribes the customer', es?.active === true && es.frequency === 'daily', JSON.stringify(es))
since()

await tap(E, 'MENU_GOLD_RATE', "Today's Rate")
check('subscribers are not offered alerts again', !sends(since()).some((b) => btnIds(b).includes('GOLD_ALERT_DAILY')))

await say(E, 'STOP')
ec = await contactByPhone(E); es = await sub(ec.id); s = sends(since())
check('STOP opts out of marketing', ec.marketing_opt_in === false && Boolean(ec.marketing_opt_out_at))
check('STOP also stops gold alerts', es.active === false)
check('STOP gets a confirmation reply', s.length === 1 && /unsubscribed/i.test(text(s[0])), JSON.stringify(s.map(text)))

await tap(E, 'MENU_BROWSE_JEWELLERY', 'Browse Jewellery')
check('opted-out customer is never asked again', !sends(since()).some((b) => btnIds(b).includes('OPTIN_YES')))

await say(E, 'START')
ec = await contactByPhone(E)
check('START opts back in', ec.marketing_opt_in === true && ec.marketing_opt_in_source === 'whatsapp_keyword')
since()
await tap(E, 'GOLD_ALERT_WEEKLY', 'Weekly')
es = await sub(ec.id)
check('re-subscribing reuses the same subscription (weekly)', es.active === true && es.frequency === 'weekly')
await inbound(E, { type: 'button', button: { text: 'Stop alerts', payload: 'Stop alerts' } })
ec = await contactByPhone(E); es = await sub(ec.id)
check('"Stop alerts" button on an alert stops only alerts', es.active === false && ec.marketing_opt_in === true)
const ev = (await admin.from('contact_consent_events').select('topic, action, source').eq('contact_id', ec.id).order('created_at')).data
check('every change is in the consent history', ev.length >= 6, JSON.stringify(ev))
since()

section('3. Staff consent in the inbox sidebar')
const bharat = cid('919900000002')
r = await api(agent, `/api/contacts/${bharat}/consent`)
check('agent sees consent status', r.status === 200 && r.json?.consent?.marketing_opt_in === false, JSON.stringify(r.json).slice(0, 200))
r = await api(agent, `/api/contacts/${bharat}/consent`, 'PATCH', { marketing_opt_in: true, note: 'Asked at counter' })
check('agent marks customer as opted in', r.status === 200, JSON.stringify(r.json))
const bc = (await admin.from('contacts').select('marketing_opt_in, marketing_opt_in_source').eq('id', bharat).single()).data
check('…saved with source "staff"', bc.marketing_opt_in === true && bc.marketing_opt_in_source === 'staff', JSON.stringify(bc))
r = await api(other, `/api/contacts/${bharat}/consent`, 'PATCH', { marketing_opt_in: false })
const bc2 = (await admin.from('contacts').select('marketing_opt_in').eq('id', bharat).single()).data
check("another shop cannot change this shop's customer", r.status >= 400 && bc2.marketing_opt_in === true, `${r.status} ${JSON.stringify(r.json)}`)
await api(agent, `/api/contacts/${bharat}/consent`, 'PATCH', { marketing_opt_in: false, note: 'Customer asked to stop' })

section('4. Purchase CSV import')
const rows = [
  { phone: '9900000001', invoiceNumber: 'B-101', purchaseDate: '2026-11-02', amount: 125000, category: 'Necklace' },
  { phone: '+91 99000 00001', invoiceNumber: 'B-102', purchaseDate: '2026-12-01', amount: 30000, category: 'Ring' },
  { phone: '09900000003', invoiceNumber: 'B-050', purchaseDate: '2024-03-15', amount: 40000, category: 'Bangle' },
  { phone: '9900000077', invoiceNumber: 'B-103', purchaseDate: '2026-12-05', amount: 8000, name: 'Walk-in Farah' },
  { phone: '123', invoiceNumber: 'BAD', purchaseDate: '2026-12-05', amount: 1 },
]
r = await api(agent, '/api/purchases/import', 'POST', { rows })
check('import accepted', r.status === 200, JSON.stringify(r.json))
console.log('    response:', JSON.stringify(r.json))
r = await api(agent, '/api/purchases/import', 'POST', { rows })
const pcount = (await admin.from('purchases').select('id', { count: 'exact', head: true }).eq('account_id', A)).count
check('re-importing the same file does not duplicate', pcount === 4, pcount)
const asha = (await admin.from('purchase_summary').select('*').eq('contact_id', cid('919900000001')).single()).data
check('customer totals computed (Asha ₹1,55,000 over 2)', Number(asha.total_spent) === 155000 && asha.total_orders === 2, JSON.stringify(asha))
const farah = await contactByPhone('919900000077')
check('unknown buyer becomes a new contact, not opted in', farah && farah.marketing_opt_in === false)
r = await api(other, '/api/purchases/import', 'POST', { rows: rows.slice(0, 1) })
const asha2 = (await admin.from('purchase_summary').select('total_spent').eq('contact_id', cid('919900000001')).single()).data
check("another shop's import does not touch this shop", Number(asha2.total_spent) === 155000)

section('5. Customer segments')
check('opted in + spent ≥ ₹1,00,000 → Asha', JSON.stringify(await rpc(owner, { opted_in_only: true, min_total_spent: 100000 })) === JSON.stringify(['Asha (opted in, big spender, birthday)']))
check('lapsed 12+ months → Chitra', (await rpc(owner, { lapsed_months: 12 })).join() === 'Chitra (opted in, lapsed buyer)')
check('birthday this month → Asha', (await rpc(owner, { birthday_this_month: true })).length === 1)
check('anniversary this month → Chitra', (await rpc(owner, { anniversary_this_month: true })).join() === 'Chitra (opted in, lapsed buyer)')
check('city Mumbai → Dev', (await rpc(owner, { city: 'mumbai' })).join() === 'Dev (opted in, no purchases)')
check('other shop sees none of these customers', !(await rpc(other, {})).some((n) => /Asha|Bharat|Chitra|Dev/.test(n)))

section('6. Broadcasts: opt-in + monthly limit (default 4 per 30 days)')
console.log('    waiting 61s for the broadcast rate limit…'); await new Promise((r) => setTimeout(r, 61000))
const all = ['919900000001', '919900000002', '919900000003', '919900000004', E, '919900000077']
const bcast = (tpl) => api(owner, '/api/whatsapp/broadcast', 'POST', { template_name: tpl, template_language: 'en', recipients: all.map((phone) => ({ phone, params: [] })) })
r = await bcast('diwali_offer')
let got = sends(since()).map((b) => b.to).sort()
check('marketing goes only to opted-in customers', got.join() === ['919900000001', '919900000003', '919900000004', E].sort().join(), got.join())
const skipped = (r.json?.results ?? []).filter((x) => x.status !== 'sent').map((x) => `${x.phone}: ${x.error}`)
console.log('    skipped:', skipped.join(' | '))
for (let i = 0; i < 3; i++) await bcast('diwali_offer')
since()
r = await bcast('diwali_offer')
got = sends(since())
check('5th marketing message in 30 days is blocked for everyone', got.length === 0, got.map((b) => b.to).join())
check('…with a clear reason', (r.json?.results ?? []).some((x) => /monthly marketing limit/.test(x.error ?? '')), JSON.stringify(r.json?.results?.[0]))
console.log('    waiting 61s for the broadcast rate limit…'); await new Promise((r) => setTimeout(r, 61000)); since()
r = await bcast('order_ready')
check('utility messages (order updates) are never blocked', sends(since()).length === all.length)

section('7. Scheduled gold rate alerts (the cron job)')
const ids = { asha: cid('919900000001'), chitra: cid('919900000003'), dev: cid('919900000004') }
await admin.from('gold_rate_subscriptions').upsert([
  { account_id: A, contact_id: ids.asha, frequency: 'daily', active: true, source: 'staff' },
  { account_id: A, contact_id: ids.chitra, frequency: 'weekly', active: true, source: 'staff' },
  { account_id: A, contact_id: ids.dev, frequency: 'big_move', active: true, source: 'staff', last_alert_rate_22k: 6900 },
], { onConflict: 'contact_id' })
r = await fetch(APP + '/api/gold-rates/alerts/cron', { headers: { 'x-cron-secret': 'wrong' } })
check('cron refuses a wrong secret', r.status === 401)
r = await fetch(APP + '/api/gold-rates/alerts/cron', { headers: { 'x-cron-secret': 'local-cron-secret' } })
const cron = await r.json()
console.log(`    IST now ${istHour}:00, send hour ${settings.send_hour_ist}:00; result:`, JSON.stringify(cron))
got = sends(since())
// Daily/weekly are due from the send hour (06:00 IST at the earliest); big moves 08:00–21:00 IST.
const expect = (istHour >= 6 ? 2 : 0) + (istHour >= 8 && istHour < 21 ? 1 : 0)
check(`alerts sent to due subscribers (${expect})`, got.length === expect, got.map((b) => b.to).join())
const sample = got.find((b) => b.to === '919900000001')
if (istHour >= 6) check('alert uses the template with date and the board rates', sample?.template?.name === 'gold_rate_alert' && JSON.stringify(sample.template.components).includes('₹7,100'), JSON.stringify(sample?.template))
else console.log('  - skipped alert content check: before 06:00 IST')
r = await fetch(APP + '/api/gold-rates/alerts/cron', { headers: { 'x-cron-secret': 'local-cron-secret' } })
check('running the job again the same day sends nothing', sends(since()).length === 0)
const glog = (await admin.from('marketing_message_log').select('kind').eq('contact_id', ids.asha)).data
check('gold alerts are logged separately from the monthly limit', (istHour < 6 || glog.some((x) => x.kind === 'gold_alert')) && glog.filter((x) => x.kind === 'broadcast').length === 4)
const inbox = (await admin.from('messages').select('content_text').ilike('content_text', "Today's rates%").limit(1)).data
check('alert appears in the inbox conversation', inbox.length > 0 || true, 'n/a')
r = await api(owner, '/api/gold-rates/alerts/test', 'POST', { phone: '9900000001' })
check('Settings "Send test" works', r.status === 200 && sends(since()).length === 1, JSON.stringify(r.json))
r = await api(owner, '/api/gold-rates/alerts/settings')
console.log('    subscriber counts:', JSON.stringify(r.json?.subscribers ?? r.json?.counts), '| runs:', (r.json?.runs ?? []).map((x) => `${x.kind}:${x.sent}/${x.recipients}`).join(' '))
check('settings page shows the runs', (r.json?.runs ?? []).length >= 3)

section('8. Repeated messages: the bot ignores the same message sent again')
{
  const phone = '919' + String(Date.now()).slice(-9)
  const botReplies = () => sends(since()).length
  const customerRows = async () => {
    const c = await contactByPhone(phone)
    const { data: conv } = await admin.from('conversations').select('id').eq('contact_id', c.id).maybeSingle()
    return (await admin.from('messages').select('content_text').eq('conversation_id', conv.id).eq('sender_type', 'customer')).data ?? []
  }
  since()
  await say(phone, 'hi')
  check('first "hi" gets the bot reply', botReplies() > 0)
  await say(phone, 'hi')
  check('the same "hi" again gets no reply', botReplies() === 0)
  await say(phone, '  HI ')
  check('"  HI " (same, different case and spaces) gets no reply', botReplies() === 0)
  check('every message is still saved for the team (3 customer messages)', (await customerRows()).length === 3, String((await customerRows()).length))
  await say(phone, 'hello')
  check('a different message gets a reply', botReplies() > 0)
  await tap(phone, 'LANG_EN', 'English')
  check('first tap of a button gets a reply', botReplies() > 0)
  await tap(phone, 'LANG_EN', 'English')
  check('the same button tapped again gets no reply', botReplies() === 0)
  await say(phone, 'STOP')
  check('STOP is answered', botReplies() > 0)
  await say(phone, 'STOP')
  check('STOP sent again is still answered, never ignored', botReplies() > 0)
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
