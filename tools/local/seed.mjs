// Resets the LOCAL test data: three users (owner@pj.local and agent@pj.local
// in one shop, other-shop@pj.local in another; password Test@12345), four
// contacts, three approved templates and a WhatsApp config for the
// simulator's phone number id. Run with: npm run local:seed
import { createClient } from '@supabase/supabase-js'
import crypto from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdirSync, writeFileSync, copyFileSync } from 'node:fs'
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const LOCAL_DIR = process.env.LOCAL_DIR || path.join(ROOT, '.local')
if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '')) {
  console.error('Refusing to seed: NEXT_PUBLIC_SUPABASE_URL is not a local Supabase. Use npm run local:seed.')
  process.exit(1)
}
const URL = process.env.NEXT_PUBLIC_SUPABASE_URL
const admin = createClient(URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
const enc = (t) => { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', Buffer.from(process.env.ENCRYPTION_KEY, 'hex'), iv); const x = Buffer.concat([c.update(t, 'utf8'), c.final()]); return `${iv.toString('hex')}:${x.toString('hex')}:${c.getAuthTag().toString('hex')}` }
const must = ({ data, error }, what) => { if (error) throw new Error(`${what}: ${error.message}`); return data }

const users = {}
for (const [key, email] of [['owner', 'owner@pj.local'], ['agent', 'agent@pj.local'], ['other', 'other-shop@pj.local']]) {
  const { data } = await admin.auth.admin.createUser({ email, password: 'Test@12345', email_confirm: true, user_metadata: { full_name: key } })
  users[key] = data?.user?.id ?? (await admin.auth.admin.listUsers()).data.users.find((u) => u.email === email).id
}
const prof = must(await admin.from('profiles').select('user_id, account_id').in('user_id', Object.values(users)), 'profiles')
const acc = Object.fromEntries(prof.map((p) => [p.user_id, p.account_id]))
const A = acc[users.owner]
must(await admin.from('profiles').update({ account_id: A, account_role: 'agent' }).eq('user_id', users.agent), 'agent')
for (const t of ['broadcast_recipients', 'marketing_message_log', 'gold_rate_subscriptions', 'gold_rate_alert_runs', 'gold_rate_alert_settings', 'gold_rate_campaign_designs', 'purchase_summary', 'purchases', 'contact_consent_events', 'whatsapp_config']) {
  if (t === 'broadcast_recipients') { const ids = (await admin.from('broadcasts').select('id').in('account_id', Object.values(acc))).data?.map((b) => b.id) ?? []; if (ids.length) await admin.from(t).delete().in('broadcast_id', ids); await admin.from('broadcasts').delete().in('account_id', Object.values(acc)); continue }
  const { error } = await admin.from(t).delete().in('account_id', Object.values(acc))
  if (error) console.log('clear', t, error.message)
}
await admin.from('contacts').delete().in('account_id', Object.values(acc))
must(await admin.from('whatsapp_config').upsert({ user_id: users.owner, account_id: A, phone_number_id: 'PNID_LOCAL', waba_id: 'WABA_LOCAL', access_token: enc('mock-token'), status: 'connected' }, { onConflict: 'phone_number_id' }), 'config')
const tpl = (name, category, body) => ({ user_id: users.owner, account_id: A, name, category, language: 'en', status: 'APPROVED', body_text: body })
await admin.from('message_templates').delete().eq('account_id', A)
must(await admin.from('message_templates').insert([
  tpl('gold_rate_alert', 'Marketing', "Today's rates at Pradeep Jewellers ({{1}})\n\n24K Gold: {{2}}/g\n22K Gold: {{3}}/g\n18K Gold: {{4}}/g\n14K Gold: {{5}}/g\n10K Gold: {{6}}/g\n9K Gold: {{7}}/g\nSilver 999: {{8}}/g\nSilver 925: {{9}}/g\n\nRates exclude making charges and GST."),
  { ...tpl('daily_rate_invite', 'Marketing', "Would you like today's gold and silver rates from Pradeep Jewellers every day at 10:30 AM on WhatsApp?"), buttons: [{ type: 'QUICK_REPLY', text: 'Yes, subscribe' }, { type: 'QUICK_REPLY', text: 'No thanks' }] },
  tpl('diwali_offer', 'Marketing', 'Diwali offer: 20% off making charges!'),
  tpl('order_ready', 'Utility', 'Your order is ready for pickup.'),
], { defaultToNull: false }), 'templates')
const mm = String(new Date().getMonth() + 1).padStart(2, '0')
const people = [
  ['Asha (opted in, big spender, birthday)', '919900000001', { marketing_opt_in: true, marketing_opt_in_source: 'staff', birth_date: `1988-${mm}-12`, city: 'Surat' }],
  ['Bharat (not opted in)', '919900000002', {}],
  ['Chitra (opted in, lapsed buyer)', '919900000003', { marketing_opt_in: true, marketing_opt_in_source: 'staff', anniversary_date: `2012-${mm}-02` }],
  ['Dev (opted in, no purchases)', '919900000004', { marketing_opt_in: true, marketing_opt_in_source: 'staff', city: 'Mumbai' }],
]
await admin.from('contacts').delete().eq('account_id', A)
const contacts = must(await admin.from('contacts').insert(people.map(([name, phone, x]) => ({ user_id: users.owner, account_id: A, name, phone, ...x })), { defaultToNull: false }).select('id, phone'), 'contacts')
mkdirSync(LOCAL_DIR, { recursive: true })
copyFileSync(path.join(ROOT, 'tools/local/rates.default.json'), path.join(LOCAL_DIR, 'rates.json'))
writeFileSync(path.join(LOCAL_DIR, 'seed.json'), JSON.stringify({ users, A, B: acc[users.other], contacts }, null, 2))
console.log('seeded account', A, 'contacts', contacts.length)
