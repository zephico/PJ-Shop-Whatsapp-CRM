#!/usr/bin/env node
// Database tests (npm run test:db): applies every migration in
// supabase/migrations to an in-memory Postgres (PGlite) with minimal
// Supabase stubs, checks the newest two can run twice, then checks
// row-level security, segments and purchase totals. No Docker needed.
import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
process.on('unhandledRejection', (e) => { console.log('ERROR:', e.message); process.exit(1) })

import path from 'node:path'
import { fileURLToPath } from 'node:url'
const dir = process.argv[2] || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../supabase/migrations')
const db = new PGlite()

// Minimal Supabase platform stubs.
await db.exec(`
  CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
  CREATE SCHEMA auth; CREATE SCHEMA storage; CREATE SCHEMA extensions;
  CREATE TABLE auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}'::jsonb, created_at timestamptz default now());
  CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  CREATE OR REPLACE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'authenticated' $$;
  CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{}'::jsonb $$;
  CREATE TABLE storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  CREATE TABLE storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
  CREATE OR REPLACE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql AS $$ SELECT string_to_array(name, '/') $$;
  ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
  CREATE PUBLICATION supabase_realtime;
`)

const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()
const failed = []
for (const f of files) {
  try {
    await db.exec(readFileSync(`${dir}/${f}`, 'utf8'))
  } catch (e) {
    failed.push(f)
    console.log('FAIL', f, '-', e.message.split('\n')[0])
  }
}
// Idempotency: re-run the new migrations.
// Idempotency: the newest migrations must be safe to run twice.
for (const f of files.slice(-2)) {
  try {
    await db.exec(readFileSync(`${dir}/${f}`, 'utf8'))
  } catch (e) {
    failed.push(`${f} (rerun)`)
    console.log('FAIL rerun', f, '-', e.message.split('\n')[0])
  }
}
console.log(`migrations: ${files.length} applied, failed: ${failed.join(', ') || 'none'}`)
if (failed.length) process.exit(1)

let pass = 0, fail = 0
const check = (name, cond, extra = '') => { if (cond) { pass++; console.log('  ✓', name) } else { fail++; console.log('  ✗', name, extra) } }
const q = async (sql, params) => (await db.query(sql, params)).rows
const one = async (sql, params) => (await q(sql, params))[0]

// Supabase-like grants (Supabase sets these via default privileges, not migrations).
await db.exec(`
  GRANT USAGE ON SCHEMA public, auth TO authenticated, service_role;
  GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated, service_role;
  GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public, auth TO authenticated, service_role;
`)

// Seed: two accounts, A (owner+agent) and B (owner).
const uA = (await one(`INSERT INTO auth.users(email) VALUES ('a@x') RETURNING id`)).id
const uAgent = (await one(`INSERT INTO auth.users(email) VALUES ('agent@x') RETURNING id`)).id
const uB = (await one(`INSERT INTO auth.users(email) VALUES ('b@x') RETURNING id`)).id
// The signup trigger creates an account + owner profile per user.
const accA = (await one(`SELECT account_id FROM profiles WHERE user_id=$1`, [uA])).account_id
const accB = (await one(`SELECT account_id FROM profiles WHERE user_id=$1`, [uB])).account_id
check('signup trigger created accounts', Boolean(accA && accB && accA !== accB))
await q(`UPDATE profiles SET account_id=$1, account_role='agent' WHERE user_id=$2`, [accA, uAgent])
const mk = async (acc, user, phone, extra = {}) => (await one(
  `INSERT INTO contacts(user_id, account_id, phone, name, marketing_opt_in, birth_date, anniversary_date, city)
   VALUES ($1,$2,$3,$3,$4,$5,$6,$7) RETURNING id`,
  [user, acc, phone, extra.opt ?? false, extra.birth ?? null, extra.anniv ?? null, extra.city ?? null])).id
const thisMonth = new Date().toISOString().slice(5, 7)
const c1 = await mk(accA, uA, '919800000001', { opt: true, birth: `1990-${thisMonth}-05`, city: 'Surat' })
const c2 = await mk(accA, uA, '919800000002', { opt: false })
const c3 = await mk(accA, uA, '919800000003', { opt: true, anniv: `2015-${thisMonth}-20` })
const cB = await mk(accB, uB, '919800000009', { opt: true })

console.log('\nconstraints & defaults')
check('accounts.marketing_monthly_cap defaults to 4', (await one(`SELECT marketing_monthly_cap c FROM accounts WHERE id=$1`, [accA])).c === 4)
let threw = false; try { await q(`UPDATE accounts SET marketing_monthly_cap = 99 WHERE id=$1`, [accA]) } catch { threw = true }
check('cap above 60 rejected', threw)
threw = false; try { await q(`INSERT INTO gold_rate_subscriptions(account_id, contact_id, frequency) VALUES ($1,$2,'hourly')`, [accA, c1]) } catch { threw = true }
check('invalid alert frequency rejected', threw)
threw = false; try { await q(`INSERT INTO gold_rate_alert_settings(account_id, send_hour_ist) VALUES ($1, 3)`, [accA]) } catch { threw = true }
check('send hour outside 6-21 rejected', threw)

console.log('\npurchases + refresh_purchase_summary')
const ins = `INSERT INTO purchases(account_id, contact_id, invoice_number, purchase_date, amount, category) VALUES ($1,$2,$3,$4,$5,$6)`
await q(ins, [accA, c1, 'INV-1', '2026-01-10', 80000, 'Ring'])
await q(ins, [accA, c1, 'INV-2', '2026-06-10', 45000, 'Ring'])
await q(ins, [accA, c1, 'INV-3', '2026-07-01', 10000, 'Chain'])
await q(ins, [accA, c3, 'INV-4', '2024-01-15', 20000, 'Bangle'])
threw = false; try { await q(ins, [accA, c3, 'INV-1', '2026-01-01', 1, null]) } catch { threw = true }
check('duplicate invoice number in same account rejected', threw)
await q(ins, [accB, cB, 'INV-1', '2026-01-01', 5, 'Ring'])
check('same invoice number allowed in another account', true)
const n = (await one(`SELECT refresh_purchase_summary($1, $2::uuid[]) n`, [accA, [c1, c3]])).n
check('refresh_purchase_summary updates 2 contacts', n === 2, `got ${n}`)
const s1 = await one(`SELECT * FROM purchase_summary WHERE contact_id=$1`, [c1])
check('c1 totals: 3 orders, ₹1,35,000', s1.total_orders === 3 && Number(s1.total_spent) === 135000, JSON.stringify(s1))
check('c1 average 45000, last purchase 2026-07-01, favourite Ring',
  Number(s1.average_order_value) === 45000 && String(s1.last_purchase_date).includes('2026') && s1.favorite_category === 'Ring')
await q(`UPDATE purchases SET amount = 90000 WHERE invoice_number='INV-1' AND account_id=$1`, [accA])
await q(`SELECT refresh_purchase_summary($1, $2::uuid[])`, [accA, [c1]])
check('re-refresh recomputes (not accumulates)', Number((await one(`SELECT total_spent t FROM purchase_summary WHERE contact_id=$1`, [c1])).t) === 145000)

console.log('\nfilter_contacts_by_segment (as owner of A)')
await db.exec(`SET ROLE authenticated`)
await q(`SELECT set_config('request.jwt.claim.sub', $1, false)`, [uA])
const seg = async (f) => (await q(`SELECT id FROM filter_contacts_by_segment($1::jsonb)`, [JSON.stringify(f)])).map((r) => r.id).sort()
check('empty segment = all 3 contacts of A only', JSON.stringify(await seg({})) === JSON.stringify([c1, c2, c3].sort()))
check('opted_in_only', JSON.stringify(await seg({ opted_in_only: true })) === JSON.stringify([c1, c3].sort()))
check('min_total_spent 100000 → c1', JSON.stringify(await seg({ min_total_spent: 100000 })) === JSON.stringify([c1]))
check('lapsed 12 months → c3 only (c2 never bought)', JSON.stringify(await seg({ lapsed_months: 12 })) === JSON.stringify([c3]))
check('has_purchased → c1, c3', JSON.stringify(await seg({ has_purchased: true })) === JSON.stringify([c1, c3].sort()))
check('birthday_this_month → c1', JSON.stringify(await seg({ birthday_this_month: true })) === JSON.stringify([c1]))
check('anniversary_this_month → c3', JSON.stringify(await seg({ anniversary_this_month: true })) === JSON.stringify([c3]))
check('city is case-insensitive', JSON.stringify(await seg({ city: 'surat' })) === JSON.stringify([c1]))
check('purchase_category ring → c1 only (not account B\'s Ring buyer)', JSON.stringify(await seg({ purchase_category: 'ring' })) === JSON.stringify([c1]))
check('purchase_category "bangle, chain" → c1, c3 (any term)', JSON.stringify(await seg({ purchase_category: 'bangle, chain' })) === JSON.stringify([c1, c3].sort()))
check('purchase_category blank → no constraint', (await seg({ purchase_category: '  ' })).length === 3)
check('purchase_category with no match → none', (await seg({ purchase_category: 'bridal' })).length === 0)
check('purchase_category combines with spend', JSON.stringify(await seg({ purchase_category: 'bangle', min_total_spent: 100000 })) === '[]')
check('combined filters AND together', (await seg({ opted_in_only: true, min_total_spent: 100000, birthday_this_month: true })).length === 1)

console.log('\nrow-level security')
check('owner A cannot see B purchases', (await q(`SELECT 1 FROM purchases WHERE account_id=$1`, [accB])).length === 0)
check('owner A sees own purchases', (await q(`SELECT 1 FROM purchases`)).length === 4)
threw = false; try { await q(`INSERT INTO marketing_message_log(account_id, contact_id, kind) VALUES ($1,$2,'broadcast')`, [accA, c1]) } catch { threw = true }
check('browser user cannot write marketing_message_log (cap cannot be faked)', threw)
await q(`INSERT INTO contact_consent_events(account_id, contact_id, topic, action, source) VALUES ($1,$2,'marketing','opt_in','staff')`, [accA, c1])
check('agent+ can insert consent events', true)
const upd = await q(`UPDATE contact_consent_events SET source='x' RETURNING id`)
check('consent events cannot be edited (append-only)', upd.length === 0)
const del = await q(`DELETE FROM contact_consent_events RETURNING id`)
check('consent events cannot be deleted', del.length === 0)
threw = false; try { await q(`INSERT INTO contact_consent_events(account_id, contact_id, topic, action, source) VALUES ($1,$2,'marketing','opt_in','staff')`, [accB, cB]) } catch { threw = true }
check('cannot insert consent events into another account', threw)

await q(`SELECT set_config('request.jwt.claim.sub', $1, false)`, [uAgent])
threw = false; try { await q(`INSERT INTO gold_rate_alert_settings(account_id, enabled) VALUES ($1, true)`, [accA]) } catch { threw = true }
check('agent cannot change gold alert settings (admin only)', threw)
await q(`INSERT INTO gold_rate_subscriptions(account_id, contact_id, frequency) VALUES ($1,$2,'weekly')`, [accA, c1])
check('agent can manage subscriptions', true)
threw = false; try { await q(`INSERT INTO gold_rate_campaign_designs(account_id, image_url) VALUES ($1, 'https://x/a.jpg')`, [accA]) } catch { threw = true }
check('agent cannot add campaign designs (admin only)', threw)
await db.exec(`RESET ROLE`)
threw = false; try { await q(`INSERT INTO gold_rate_alert_settings(account_id, audience) VALUES ($1, 'everyone')`, [accA]) } catch { threw = true }
check('audience accepts only subscribers / all_opted_in', threw)
await db.exec(`SET ROLE authenticated`)
check('gold_alert_subscribers segment → c1', JSON.stringify(await seg({ gold_alert_subscribers: true })) === JSON.stringify([c1]))

await q(`SELECT set_config('request.jwt.claim.sub', $1, false)`, [uB])
check('owner B segment sees only B contacts', JSON.stringify(await seg({})) === JSON.stringify([cB]))
check('owner B cannot read A subscriptions', (await q(`SELECT 1 FROM gold_rate_subscriptions`)).length === 0)
check('owner B cannot read A designs', (await q(`SELECT 1 FROM gold_rate_campaign_designs`)).length === 0)
const r = await one(`SELECT refresh_purchase_summary($1, $2::uuid[]) n`, [accA, [c1]])
check('B cannot recompute A totals through the function (RLS applies)', r.n === 0, `n=${r.n}`)
await db.exec(`RESET ROLE`)

console.log('\nfollow-ups')
await db.exec(`RESET ROLE`)
const fuIns = `INSERT INTO follow_ups(account_id, contact_id, assigned_to, due_at, source) VALUES ($1,$2,$3,now(),$4) RETURNING id`
const fu1 = (await one(fuIns, [accA, c1, uAgent, 'manual'])).id
await db.exec(`SET ROLE authenticated`)
await q(`SELECT set_config('request.jwt.claim.sub', $1, false)`, [uAgent])
check('agent can read follow-ups of the account', (await q(`SELECT 1 FROM follow_ups`)).length === 1)
await q(`UPDATE follow_ups SET status='done' WHERE id=$1`, [fu1])
check('agent can complete a follow-up', (await one(`SELECT status s FROM follow_ups WHERE id=$1`, [fu1])).s === 'done')
check('agent can add a follow-up', (await q(`INSERT INTO follow_ups(account_id, contact_id, due_at) VALUES ($1,$2,now()) RETURNING id`, [accA, c2])).length === 1)
threw = false; try { await q(`INSERT INTO follow_up_settings(account_id, auto_interested_enabled) VALUES ($1, true)`, [accA]) } catch { threw = true }
check('agent cannot change follow-up settings (admin only)', threw)
threw = false; try { await q(`INSERT INTO follow_ups(account_id, contact_id, due_at, status) VALUES ($1,$2,now(),'snoozed')`, [accA, c1]) } catch { threw = true }
check('unknown follow-up status rejected', threw)
await q(`SELECT set_config('request.jwt.claim.sub', $1, false)`, [uA])
await q(`INSERT INTO follow_up_settings(account_id, auto_interested_enabled, auto_due_hours) VALUES ($1, true, 12)`, [accA])
check('owner can switch the automatic rule on', (await one(`SELECT auto_interested_enabled e FROM follow_up_settings`)).e === true)
threw = false; try { await q(`UPDATE follow_up_settings SET auto_due_hours = 0 WHERE account_id=$1`, [accA]) } catch { threw = true }
check('auto due hours below 1 rejected', threw)
await q(`SELECT set_config('request.jwt.claim.sub', $1, false)`, [uB])
check('owner B cannot see A follow-ups', (await q(`SELECT 1 FROM follow_ups`)).length === 0)
check('owner B cannot see A follow-up settings', (await q(`SELECT 1 FROM follow_up_settings`)).length === 0)
threw = false; try { await q(`INSERT INTO follow_ups(account_id, contact_id, due_at) VALUES ($1,$2,now())`, [accA, c1]) } catch { threw = true }
check('B cannot add a follow-up to A', threw)
await db.exec(`RESET ROLE`)
await q(`INSERT INTO follow_ups(account_id, contact_id, due_at, source) VALUES ($1,$2,now(),'auto_interested')`, [accA, c3])
threw = false; try { await q(`INSERT INTO follow_ups(account_id, contact_id, due_at, source) VALUES ($1,$2,now(),'auto_interested')`, [accA, c3]) } catch { threw = true }
check('automatic follow-up is created once per customer', threw)
// ---- contact source (045) ---------------------------------------
await db.exec(`RESET ROLE`)
await q(`UPDATE contacts SET source='instagram' WHERE id=$1`, [c1])
await q(`UPDATE contacts SET source='walk_in' WHERE id=$1`, [c2])
await db.exec(`SET ROLE authenticated`)
await q(`SELECT set_config('request.jwt.claim.sub', $1, false)`, [uA])
const tagSrc = await one(`INSERT INTO tags(user_id, account_id, name, color) VALUES ($1,$2,'src-test','#000') RETURNING id`, [uA, accA])
await q(`INSERT INTO contact_tags(contact_id, tag_id) VALUES ($1,$2),($3,$2),($4,$2)`, [c1, tagSrc.id, c2, c3])
const bySrc = async (src) => (await q(`SELECT (contact).id id FROM filter_contacts_by_tags($1::uuid[], NULL, 25, 0, $2)`, [[tagSrc.id], src])).map((r) => r.id)
check('source filter: instagram → c1 only', JSON.stringify(await bySrc('instagram')) === JSON.stringify([c1]))
check('source filter: walk_in → c2 only', JSON.stringify(await bySrc('walk_in')) === JSON.stringify([c2]))
check('source filter: __unknown → c3 (no source)', JSON.stringify(await bySrc('__unknown')) === JSON.stringify([c3]))
check('source filter: none → all tagged contacts', (await bySrc(null)).length === 3)

await q(`INSERT INTO source_links(account_id, code, source, label) VALUES ($1,'DIWALI25','newspaper_hoarding','Diwali ad')`, [accA])
check('admin can create a source link', (await q(`SELECT 1 FROM source_links`)).length === 1)
threw = false; try { await q(`INSERT INTO source_links(account_id, code, source, label) VALUES ($1,'DIWALI25','google','dup')`, [accA]) } catch { threw = true }
check('same code twice in one account rejected', threw)
threw = false; try { await q(`INSERT INTO source_links(account_id, code, source, label) VALUES ($1,'bad code!','google','x')`, [accA]) } catch { threw = true }
check('invalid code format rejected', threw)
await q(`SELECT set_config('request.jwt.claim.sub', $1, false)`, [uAgent])
threw = false; try { await q(`INSERT INTO source_links(account_id, code, source, label) VALUES ($1,'AGENT1','google','x')`, [accA]) } catch { threw = true }
check('agent cannot create source links (admin only)', threw)
check('agent can read source links', (await q(`SELECT 1 FROM source_links`)).length === 1)
await q(`SELECT set_config('request.jwt.claim.sub', $1, false)`, [uB])
check('owner B cannot read A source links', (await q(`SELECT 1 FROM source_links`)).length === 0)
await db.exec(`RESET ROLE`)

console.log('\nbirthday wishes')
await q(`INSERT INTO birthday_wish_sent(account_id, contact_id, wish_year) VALUES ($1,$2,2027)`, [accA, c1])
threw = false; try { await q(`INSERT INTO birthday_wish_sent(account_id, contact_id, wish_year) VALUES ($1,$2,2027)`, [accA, c1]) } catch { threw = true }
check('a customer cannot be wished twice in the same year', threw)
await q(`INSERT INTO birthday_wish_sent(account_id, contact_id, wish_year) VALUES ($1,$2,2028)`, [accA, c1])
check('but can be wished again next year', true)
threw = false; try { await q(`INSERT INTO marketing_message_log(account_id, contact_id, kind) VALUES ($1,$2,'birthday')`, [accA, c1]) } catch { threw = true }
check('marketing log accepts the birthday kind', !threw)
threw = false; try { await q(`INSERT INTO birthday_wish_settings(account_id, send_hour_ist) VALUES ($1, 3)`, [accA]) } catch { threw = true }
check('send hour outside 6-21 is rejected', threw)
await db.exec(`SET ROLE authenticated`)
await q(`SELECT set_config('request.jwt.claim.sub', $1, false)`, [uAgent])
threw = false; try { await q(`INSERT INTO birthday_wish_settings(account_id, enabled) VALUES ($1, true)`, [accA]) } catch { threw = true }
check('agent cannot change birthday settings (admin only)', threw)
await q(`SELECT set_config('request.jwt.claim.sub', $1, false)`, [uA])
await q(`INSERT INTO birthday_wish_settings(account_id, enabled, template_name) VALUES ($1, true, 'birthday_wish')`, [accA])
check('owner can change birthday settings', true)
await q(`SELECT set_config('request.jwt.claim.sub', $1, false)`, [uB])
check('owner B cannot read A birthday settings', (await q(`SELECT 1 FROM birthday_wish_settings`)).length === 0)
check('owner B cannot read A birthday history', (await q(`SELECT 1 FROM birthday_wish_sent`)).length === 0)
await db.exec(`RESET ROLE`)

console.log('\nconversation states (anniversary question)')
for (const st of ['AWAITING_ANNIVERSARY_CONSENT', 'AWAITING_ANNIVERSARY', 'AWAITING_BIRTHDAY', 'HUMAN_HANDOFF']) {
  threw = false; try { await q(`UPDATE contacts SET conversation_state = $2 WHERE id = $1`, [c1, st]) } catch { threw = true }
  check(`contacts accept the ${st} state`, !threw)
}
threw = false; try { await q(`UPDATE contacts SET conversation_state = 'NOT_A_STATE' WHERE id = $1`, [c1]) } catch { threw = true }
check('unknown conversation states are rejected', threw)

console.log('\nrefresh_audience_tags (automatic New / Interested tags)')
const chat = async (acc, user, contact, daysAgo) => {
  const cv = (await one(`INSERT INTO conversations(user_id, account_id, contact_id) VALUES ($1,$2,$3) RETURNING id`, [user, acc, contact])).id
  for (const d of daysAgo) {
    await q(`INSERT INTO messages(conversation_id, sender_type, content_type, content_text, created_at)
             VALUES ($1,'customer','text','hi', NOW() - make_interval(days => $2, hours => 1))`, [cv, d])
  }
  // An agent reply is never counted as the customer messaging us.
  await q(`INSERT INTO messages(conversation_id, sender_type, content_type, content_text) VALUES ($1,'agent','text','reply')`, [cv])
}
const cNew = await mk(accA, uA, '919800000005')
await chat(accA, uA, cNew, [0, 0, 0])    // several messages, one day  -> New
await chat(accA, uA, c2, [10, 0])        // two different days          -> Interested
await chat(accA, uA, c3, [20, 1])        // two days but has bought     -> neither
await q(`INSERT INTO purchases(account_id, contact_id, invoice_number, purchase_date, amount) VALUES ($1,$2,'T-1',CURRENT_DATE,100)`, [accA, c3])
const tagsOf = async (c) => (await q(
  `SELECT t.name FROM contact_tags ct JOIN tags t ON t.id = ct.tag_id
   WHERE ct.contact_id = $1 AND t.name IN ('New customer','Interested but not purchased') ORDER BY t.name`, [c])).map((r) => r.name)
await q(`SELECT refresh_audience_tags($1)`, [accA])
check('one day of messages, no purchase → New customer', JSON.stringify(await tagsOf(cNew)) === JSON.stringify(['New customer']))
check('messages on two days, no purchase → Interested', JSON.stringify(await tagsOf(c2)) === JSON.stringify(['Interested but not purchased']))
check('a customer who bought gets neither tag', (await tagsOf(c3)).length === 0)
check('contacts with no messages get neither tag', (await tagsOf(await mk(accA, uA, '919800000004'))).length === 0)
await q(`UPDATE messages SET created_at = created_at - interval '40 days' WHERE conversation_id IN (SELECT id FROM conversations WHERE contact_id = $1)`, [cNew])
await q(`SELECT refresh_audience_tags($1)`, [accA])
check('a single-day chat older than 30 days drops out of New', (await tagsOf(cNew)).length === 0)
await q(`INSERT INTO purchases(account_id, contact_id, invoice_number, purchase_date, amount) VALUES ($1,$2,'T-2',CURRENT_DATE,100)`, [accA, c2])
await q(`SELECT refresh_audience_tags($1)`, [accA])
check('buying removes the Interested tag', (await tagsOf(c2)).length === 0)
check('other accounts are not touched', (await q(`SELECT 1 FROM tags WHERE account_id = $1 AND name = 'New customer'`, [accB])).length === 0)
await db.exec(`RESET ROLE`)

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
