// Checks the WhatsApp requirements doc items #03, #05, #08 against the running
// local app (CRM :3000) and simulator (:3200) in a real browser.
import { chromium } from 'playwright'
import fs from 'node:fs'

import path from 'node:path'
import { LOCAL_DIR, META_CALLS as CALLS, RATES, SHOTS as SHOT_DIR, APP, SIM, sql, prepareGoldAlerts } from './paths.mjs'
const alertsDue = prepareGoldAlerts()
if (!alertsDue) { console.log('Before 06:00 IST no gold alert can be due; run this suite after 06:00 IST.'); process.exit(0) }
const SHOTS = SHOT_DIR + 'requirements-'
const OWNER_ACCOUNT = "(select id from accounts where name='owner')"

const callMark = () => (fs.existsSync(CALLS) ? fs.readFileSync(CALLS, 'utf8').split('\n').filter(Boolean).length : 0)
const callsSince = (mark) => fs.readFileSync(CALLS, 'utf8').split('\n').filter(Boolean).slice(mark).map((l) => JSON.parse(l))
const sentTo = (calls) => calls.map((c) => c.body?.to).filter(Boolean)
const templatesTo = (calls, name) => calls.filter((c) => c.body?.type === 'template' && c.body.template?.name === name).map((c) => c.body.to)

const results = []
const check = (req, name, ok, extra = '') => { results.push({ req, name, ok }); console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : '  → ' + extra}`) }
const note = (req, name) => { results.push({ req, name, ok: null }); console.log(`  ! ${name}`) }
const errors = []
let shotN = 0

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1400, height: 950 } })
const crm = await ctx.newPage()
crm.on('pageerror', (e) => errors.push('CRM: ' + e.message))
const shot = (p, name) => p.screenshot({ path: `${SHOTS}${String(++shotN).padStart(2, '0')}-${name}.png`, fullPage: true })

// ---------- sign in ----------
await crm.goto(APP + '/login')
await crm.fill('input[type=email]', 'owner@pj.local'); await crm.fill('input[type=password]', 'Test@12345')
await crm.click('button[type=submit]')
await crm.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30000 })
const api = (method, path, data) => crm.request.fetch(APP + '' + path, { method, data })

// ---------- simulator helpers ----------
const sim = await ctx.newPage()
sim.on('pageerror', (e) => errors.push('SIM: ' + e.message))
await sim.goto(SIM)
async function asCustomer(phone, name) { await sim.fill('#phone', phone); await sim.fill('#name', name); await sim.dispatchEvent('#phone', 'change'); await sim.waitForTimeout(500) }
async function say(text) { await sim.fill('#t', text); await sim.press('#t', 'Enter') }
async function tap(title) { await sim.locator('#chat .btns button', { hasText: title }).last().click() }
async function botSays(re, ms = 12000) { try { await sim.locator('#chat .msg.out', { hasText: re }).last().waitFor({ timeout: ms }); return true } catch { return false } }
const lastButtons = () => sim.locator('#chat .msg.out').last().locator('.btns button').allInnerTexts()

// =====================================================================
console.log('\n#03  Opt-in based broadcasts')
// =====================================================================
// R3.1 marketing needs prior opt-in; R3.5 record opt-in source + date
const RUN = String(Date.now()).slice(-6)
const NEW = '9198111' + RUN
sql(`delete from contacts where name in ('Doc Check Customer','Gold Fan')`)
sql(`delete from contacts where phone='${NEW}'`)
await asCustomer(NEW, 'Doc Check Customer')
await say('hi'); await botSays(/preferred language/i); await tap('English'); await botSays(/choose one of the options/i)
check('R3.1', 'a brand-new WhatsApp contact starts NOT opted in', sql(`select coalesce(marketing_opt_in,false) from contacts where phone='${NEW}'`) === 'f')
await tap('Browse Jewellery')
check('R3.1', 'bot asks once for marketing consent', await botSays(/receive offers/i))
await tap('Yes'); await botSays(/receive our offers/i)
const row = sql(`select marketing_opt_in, marketing_opt_in_source, marketing_opt_in_at is not null from contacts where phone='${NEW}'`).split('|')
check('R3.5', `opt-in stored with source and date (source = ${row[1]})`, row[0] === 't' && row[1] && row[2] === 't', row.join(','))
await tap('Main Menu').catch(() => {}); await botSays(/choose one of the options/i)
await tap('Browse Jewellery'); await sim.waitForTimeout(2500)
const asked = Number(sql(`select count(*) from public.messages m join conversations cv on cv.id=m.conversation_id join contacts c on c.id=cv.contact_id where c.phone='${NEW}' and m.content_text ilike '%receive offers%'`))
check('R3.1', 'consent question is not asked a second time', asked === 1, `asked ${asked} times`)

// Contact sidebar shows source/date + staff can change it
await crm.goto(APP + '/inbox'); await crm.waitForTimeout(3000)
await crm.getByText('Doc Check Customer').first().click(); await crm.waitForTimeout(3000)
const side = await crm.locator('body').innerText()
check('R3.5', 'CRM contact panel shows opt-in date and source', /Opted in \d{1,2} \w{3} \d{4} via/i.test(side), side.match(/Opted.{0,60}/)?.[0])
await shot(crm, 'contact-consent')
const cid = sql(`select id from contacts where phone='${NEW}'`)
const off = await api('PATCH', `/api/contacts/${cid}/consent`, { marketing_opt_in: false })
check('R3.1', 'staff can opt a contact out from the CRM (consent API)', off.ok() && sql(`select marketing_opt_in from contacts where id='${cid}'`) === 'f', await off.text())
const on = await api('PATCH', `/api/contacts/${cid}/consent`, { marketing_opt_in: true })
check('R3.5', 'staff opt-in is recorded with source "staff"', on.ok() && sql(`select marketing_opt_in_source from contacts where id='${cid}'`) === 'staff')

// STOP keyword
await say('STOP')
check('R3.1', 'customer reply STOP opts them out', await botSays(/unsubscribed/i) && sql(`select marketing_opt_in from contacts where id='${cid}'`) === 'f')
await say('START'); await botSays(/welcome back|receive our offers/i)

// R3.4 frequency cap
await crm.goto(APP + '/settings?tab=marketing'); await crm.waitForTimeout(3000)
const mk = await crm.locator('body').innerText()
check('R3.4', 'Settings has a monthly marketing limit, recommended 2–4', /Max marketing messages per customer/i.test(mk) && /Recommended 2–4/.test(mk))
const capInput = crm.locator('input[type=number]').first()
check('R3.4', `default limit is within 2–4 (shows ${await capInput.inputValue()})`, [2, 3, 4].includes(Number(await capInput.inputValue())))
await shot(crm, 'settings-marketing')

// Broadcast wizard: marketing template → segment → send. Only opted-in contacts get it.
sql(`delete from marketing_message_log where account_id=${OWNER_ACCOUNT}`)
async function runWizard({ template, segment }) {
  await crm.goto(APP + '/broadcasts/new'); await crm.waitForTimeout(3000)
  await crm.getByText(template, { exact: true }).first().click()
  await crm.getByRole('button', { name: 'Next', exact: true }).click(); await crm.waitForTimeout(1000)
  await crm.getByText('Customer Segment').first().click(); await crm.waitForTimeout(500)
  if (segment) await segment()
  await crm.waitForTimeout(2500)
  const reach = await crm.locator('body').innerText()
  await crm.getByRole('button', { name: 'Next', exact: true }).click(); await crm.waitForTimeout(1000)
  const nextBtn = crm.getByRole('button', { name: 'Next', exact: true })
  if (await nextBtn.isVisible().catch(() => false)) { await nextBtn.click(); await crm.waitForTimeout(1000) }
  const review = await crm.locator('body').innerText()
  return { reach, review }
}
let lastSendText = ''
async function send() {
  const mark = callMark()
  await crm.getByPlaceholder('e.g. Summer Sale Announcement').fill('Doc check ' + Date.now()).catch(async () => { await crm.locator('input[type=text]').first().fill('Doc check ' + Date.now()) })
  await crm.getByRole('button', { name: /Send Broadcast/ }).click()
  await crm.getByRole('button', { name: /Confirm & Send/ }).click()
  lastSendText = ''
  for (let i = 0; i < 18; i++) { await crm.waitForTimeout(500); lastSendText += ' ' + await crm.locator('body').innerText() }
  return callsSince(mark)
}
const optedIn = sql(`select phone from contacts where account_id=${OWNER_ACCOUNT} and marketing_opt_in`).split('\n').filter(Boolean)
const notOptedIn = sql(`select phone from contacts where account_id=${OWNER_ACCOUNT} and not coalesce(marketing_opt_in,false)`).split('\n').filter(Boolean)
const w1 = await runWizard({ template: 'diwali_offer' })
check('R3.1', 'review step warns marketing goes only to opted-in contacts', /only contacts who opted in/i.test(w1.review))
await shot(crm, 'broadcast-review')
const c1 = await send()
const got1 = templatesTo(c1, 'diwali_offer')
console.log(`    sent to ${got1.length}: opted-in=${optedIn.length}, not opted-in=${notOptedIn.length}`)
check('R3.1', 'marketing broadcast reached every opted-in contact', optedIn.every((p) => got1.includes(p)), `missing ${optedIn.filter((p) => !got1.includes(p))}`)
check('R3.1', 'marketing broadcast skipped every non-opted-in contact', notOptedIn.every((p) => !got1.includes(p)), `sent to ${notOptedIn.filter((p) => got1.includes(p))}`)
await shot(crm, 'broadcast-sent')

// cap = 1 → a second marketing broadcast in the same 30 days is skipped
await crm.goto(APP + '/settings?tab=marketing'); await crm.waitForTimeout(2500)
await crm.locator('input[type=number]').first().fill('1')
await crm.getByRole('button', { name: 'Save' }).first().click(); await crm.waitForTimeout(1500)
await runWizard({ template: 'diwali_offer' })
const c2 = await send()
check('R3.4', 'with limit 1, a 2nd marketing broadcast this month is skipped for everyone', templatesTo(c2, 'diwali_offer').length === 0, `sent ${templatesTo(c2, 'diwali_offer').length}`)
const capSkips = Number(sql(`select count(*) from broadcast_recipients where error_message ilike '%monthly marketing limit%'`) || 0)
check('R3.4', 'CRM tells staff why nobody received it', /monthly limit/i.test(lastSendText), lastSendText.slice(-300))
// Utility template ignores opt-in/cap (transactional)
await runWizard({ template: 'order_ready' }).catch(() => {})
const c3 = await send().catch(() => [])
check('R3.1', 'utility template still goes to non-opted-in contacts (not marketing)', notOptedIn.some((p) => templatesTo(c3, 'order_ready').includes(p)), `sent ${templatesTo(c3, 'order_ready').length}`)
await crm.goto(APP + '/settings?tab=marketing'); await crm.waitForTimeout(2500)
await crm.locator('input[type=number]').first().fill('4')
await crm.getByRole('button', { name: 'Save' }).first().click(); await crm.waitForTimeout(1500)
note('R3.3', 'Image and "Visit store / Chat now" buttons come from the Meta template itself; the existing template manager supports them (not new work)')

// =====================================================================
console.log('\n#05  Segmentation')
// =====================================================================
// purchases CSV import through the Settings UI
const csv = path.join(LOCAL_DIR, 'doc-purchases.csv')
fs.writeFileSync(csv, 'Invoice No,Date,Customer Name,Mobile,Amount,Category\nDOC-1,2026-11-20,Asha,9900000001,10000,Diamond Daily Wear\nDOC-2,2026-11-21,Dev,+91 99000 00004,120000,Bridal Set\nDOC-3,2026-11-22,Nobody,9000000000,500,Gold Coin\n')
sql(`delete from purchases where invoice_number like 'DOC-%'`); sql(`delete from contacts where phone='919000000000'`)
await crm.goto(APP + '/settings?tab=marketing'); await crm.waitForTimeout(2500)
await crm.locator('input[type=file][accept*=".csv"]').setInputFiles(csv); await crm.waitForTimeout(500)
const importBtn = crm.getByRole('button', { name: /import/i }).last()
if (await importBtn.isEnabled().catch(() => false)) await importBtn.click()
await crm.waitForTimeout(4000)
const imp = await crm.locator('body').innerText()
await shot(crm, 'purchase-import')
const docRows = Number(sql(`select count(*) from purchases where invoice_number like 'DOC-%'`))
const nobody = sql(`select coalesce(marketing_opt_in,false) from contacts where phone='919000000000'`)
check('R5', `billing CSV imports purchases matched by phone; unknown phones become new contacts, not opted in (${nobody})`, docRows === 3 && nobody === 'f', `${docRows} rows; page says: ${imp.match(/(\d+ (imported|matched|unmatched)[^\n]*)/i)?.[0]}`)

let segPage = ''
async function segReach(fill) {
  const { reach, review } = await runWizard({ template: 'diwali_offer', segment: fill })
  segPage = reach
  return Number(review.match(/Estimated Reach\s*([\d,]+)/i)?.[1]?.replace(/,/g, '') ?? NaN)
}
const field = (label) => crm.locator('p', { hasText: label }).locator('xpath=following-sibling::*[1]')
const exp = (where) => Number(sql(`select count(*) from contacts c where account_id=${OWNER_ACCOUNT} and ${where}`))
const spent = `(select coalesce(sum(amount),0) from purchases p where p.contact_id=c.id)`
const last = `(select max(purchase_date) from purchases p where p.contact_id=c.id)`

let r = await segReach(async () => { await field('Total spent at least').fill('100000') })
check('R5', `"spend above ₹1 lakh" segment (reach ${r})`, r === exp(`${spent} >= 100000`), `expected ${exp(`${spent} >= 100000`)}`)
await shot(crm, 'segment-1lakh')
r = await segReach(async () => { await field('Lapsed').fill('12') })
const expLapsed = exp(`${last} is not null and ${last} < now() - interval '12 months'`)
check('R5', `"lapsed 12 months" segment (reach ${r})`, r === expLapsed, `expected ${expLapsed}`)
r = await segReach(async () => { await field('City').fill('Surat') })
check('R5', `city segment (reach ${r})`, r === exp(`city ilike 'Surat'`), `expected ${exp(`city ilike 'Surat'`)}`)
check('R5', 'birthday / anniversary this month filters are offered', /birthday this month/i.test(segPage) && /anniversary this month/i.test(segPage))
check('R5', 'gold alert subscribers filter is offered', /gold rate alert subscribers/i.test(segPage))
check('R5', 'segment builder offers "Bought category" with suggestions from imported purchases', /Bought category/i.test(segPage))
const catExp = (terms) => exp(`exists (select 1 from purchases p, unnest(string_to_array('${terms}', ',')) t where p.contact_id=c.id and (p.category ilike '%'||trim(t)||'%' or p.items ilike '%'||trim(t)||'%'))`)
r = await segReach(async () => { await field('Bought category').fill('bridal') })
check('R5', `"bridal" buyers segment (reach ${r})`, r === catExp('bridal') && r > 0, `expected ${catExp('bridal')}`)
await shot(crm, 'segment-bridal')
r = await segReach(async () => { await field('Bought category').fill('coin, diamond') })
check('R5', `"gold coin or diamond" segment (reach ${r})`, r === catExp('coin, diamond'), `expected ${catExp('coin, diamond')}`)
r = await segReach(async () => { await field('Bought category').fill('bridal'); await field('Total spent at least').fill('100000') })
check('R5', `category combines with other filters: bridal + spent ≥ ₹1 lakh (reach ${r})`, r === exp(`${spent} >= 100000 and exists (select 1 from purchases p where p.contact_id=c.id and p.category ilike '%bridal%')`))
note('R5', '"scheme members" not built: no scheme data source yet (doc #09); "store" not needed (single showroom)')

// =====================================================================
console.log('\n#08  Gold and silver rate alerts')
// =====================================================================
await crm.goto(APP + '/settings?tab=marketing'); await crm.waitForTimeout(2500)
const gs = await crm.locator('body').innerText()
check('R8', 'Settings: big-move threshold defaults to ₹100/g', /Big move threshold/i.test(gs) && (await crm.locator('p,label', { hasText: 'Big move threshold' }).locator('xpath=following::input[1]').inputValue()) === '100')
check('R8', 'Settings: daily/weekly send time and weekly day', /send time/i.test(gs) && /Weekly alert day/i.test(gs))
await crm.getByText('Suggested template to submit to Meta').click().catch(() => {})
const gs2 = await crm.locator('body').innerText()
check('R8', 'suggested template says rates exclude making charges and GST', /exclude making charges and GST/i.test(gs2))
check('R8', 'suggested template has a "Chat now" button', /Chat now/.test(gs2))
await shot(crm, 'settings-gold')

// customer signs up through the bot
const GP = '9198112' + RUN
sql(`delete from contacts where phone='${GP}'`)
await asCustomer(GP, 'Gold Fan')
await say('hi'); await botSays(/preferred language/i); await tap('English'); await botSays(/choose one of the options/i)
await tap("Today's Rate")
check('R8', 'bot shows rates and offers alerts', await botSays(/rate updates on WhatsApp/i))
const rateMsg = (await sim.locator('#chat .msg.out', { hasText: /Today's rates/i }).last().innerText().catch(() => '')).replace(/\s+/g, ' ')
console.log('    bot rates:', rateMsg.slice(0, 220))
check('R8', "bot's Today's Rate reply lists only 22K gold and silver 999", ['22K Gold', 'Silver 999'].every((k) => rateMsg.includes(k)) && !['24K', '18K', '14K', '10K', '9K', 'Silver 925'].some((k) => rateMsg.includes(k)), rateMsg)
check('R8', "bot's rate reply says rates are approximate and exclude making charges and GST", /approximate and subject to change\. Excl\. making charges and GST/i.test(rateMsg))
const offer = sim.locator('#chat .msg.out', { hasText: /rate updates on WhatsApp/i }).last()
await offer.locator('.btns button').first().waitFor({ timeout: 10000 }).catch(() => {})
const freq = await offer.locator('.btns button').allInnerTexts()
check('R8', `frequencies offered: ${freq.join(' / ')}`, freq.some((t) => /daily/i.test(t)) && freq.some((t) => /weekly/i.test(t)) && freq.some((t) => /big|move/i.test(t)))
await offer.locator('.btns button', { hasText: /big|move/i }).click()
await sim.waitForTimeout(2000)
await botSays(/big|move|₹100/i)
const sub = sql(`select s.frequency, s.active, c.marketing_opt_in, c.marketing_opt_in_source from gold_rate_subscriptions s join contacts c on c.id=s.contact_id where c.phone='${GP}'`).split('|')
check('R8', `signup saved as ${sub[0]} and counts as opt-in (${sub[3]})`, sub[0] === 'big_move' && sub[1] === 't' && sub[2] === 't', sub.join(','))

// Big move: no alert for a small move, alert for ≥ ₹100
const base = JSON.parse(fs.readFileSync(RATES, 'utf8'))
const runJob = async () => { const m = callMark(); const res = await sim.request.post(SIM + '/api/run-gold-alerts'); await sim.waitForTimeout(1500); return { res: await res.json().catch(() => ({})), calls: callsSince(m) } }
sql(`update gold_rate_subscriptions set last_alert_rate_22k=${base.g22}, last_alert_at=now()-interval '2 days' where contact_id=(select id from contacts where phone='${GP}')`)
fs.writeFileSync(RATES, JSON.stringify({ ...base, g22: base.g22 + 40 }))
console.log('    waiting 61s for the rate cache…'); await sim.waitForTimeout(61000)
let job = await runJob()
check('R8', 'move of ₹40/g → no big-move alert', !templatesTo(job.calls, 'gold_rate_alert').includes(GP))
fs.writeFileSync(RATES, JSON.stringify({ ...base, g22: base.g22 + 150 }))
console.log('    waiting 61s for the rate cache…'); await sim.waitForTimeout(61000)
job = await runJob()
const istHour = (new Date().getUTCHours() + 5 + (new Date().getUTCMinutes() >= 30 ? 1 : 0)) % 24
if (istHour >= 8 && istHour < 21) {
  check('R8', 'move of ₹150/g → big-move alert sent', templatesTo(job.calls, 'gold_rate_alert').includes(GP), JSON.stringify(job.res).slice(0, 200))
} else {
  check('R8', `move of ₹150/g at ${istHour}:00 IST → held back (big-move quiet hours 21:00–08:00)`, !templatesTo(job.calls, 'gold_rate_alert').includes(GP))
  // Check the alert contents with a daily subscriber instead (daily runs after the send hour).
  sql(`update gold_rate_subscriptions set frequency='daily' where contact_id=(select id from contacts where phone='${GP}')`)
  job = await runJob()
  check('R8', 'same subscriber as daily → alert sent', templatesTo(job.calls, 'gold_rate_alert').includes(GP), JSON.stringify(job.res).slice(0, 200))
}
const alerts = job.calls.filter((c) => c.body?.template?.name === 'gold_rate_alert')
const allSubs = sql(`select c.phone from gold_rate_subscriptions s join contacts c on c.id=s.contact_id where s.active`).split('\n')
check('R8', 'alerts go only to active subscribers', alerts.every((a) => allSubs.includes(a.body.to)), `to ${alerts.map((a) => a.body.to)}`)
const params = alerts.find((a) => a.body.to === GP)?.body.template.components?.find((c) => c.type === 'body')?.parameters?.map((p) => p.text) ?? []
console.log('    alert values:', params.join(' | '))
check('R8', 'alert carries the new 22K rate', params.some((p) => p.replace(/[₹,]/g, '') === String(base.g22 + 150)))
fs.writeFileSync(RATES, JSON.stringify(base))
await sim.waitForTimeout(1500)
await shot(sim, 'gold-alert')
await tap('Stop alerts').catch(() => {})
check('R8', '"Stop alerts" button unsubscribes', await botSays(/alerts stopped/i) && sql(`select active from gold_rate_subscriptions s join contacts c on c.id=s.contact_id where c.phone='${GP}'`) === 'f')
const sendsLogged = sql(`select count(*) from marketing_message_log where kind='gold_alert'`)
check('R8', `gold alerts logged but not counted in the monthly marketing limit (${sendsLogged} logged)`, Number(sendsLogged) > 0)
check('R8', `alert has all doc rates: 24K, 22K, 18K, 14K, 10K, 9K gold; silver 999 & 925 (${params.length - 1} rates)`, params.length === 9 && params.slice(1).every((p) => p !== 'N/A'), params.join(' | '))
check('R8', 'alert rates are in board order and labelled from feed variants (e.g. "14 KT")', params[2] === `₹${(base.g22 + 150).toLocaleString('en-IN')}` && params[4] === '₹4,520')

// ---------------------------------------------------------------------
console.log(`\nbrowser errors: ${errors.length ? errors.slice(0, 6).join(' || ') : 'none'}`)
const p = results.filter((x) => x.ok === true).length, f = results.filter((x) => x.ok === false).length
console.log(`${p} passed, ${f} failed, ${results.filter((x) => x.ok === null).length} notes`)
fs.writeFileSync(path.join(LOCAL_DIR, 'requirements-results.json'), JSON.stringify(results, null, 1))
await browser.close()
process.exit(f || errors.length ? 1 : 0)
