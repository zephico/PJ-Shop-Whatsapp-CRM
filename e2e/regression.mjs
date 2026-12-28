// Regression: older bot paths, Gujarati, agent reply from the inbox, every CRM page loads cleanly.
import { chromium } from 'playwright'
import fs from 'node:fs'
import { META_CALLS as CALLS, APP, SIM } from './paths.mjs'
const mark = () => fs.readFileSync(CALLS, 'utf8').split('\n').filter(Boolean).length
const since = (m) => fs.readFileSync(CALLS, 'utf8').split('\n').filter(Boolean).slice(m).map((l) => JSON.parse(l))
let pass = 0, fail = 0
const check = (n, ok, x = '') => { ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${n}${ok ? '' : '  → ' + x}`) }
const errors = []
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } })
const sim = await ctx.newPage()
sim.on('pageerror', (e) => errors.push('SIM ' + e.message))
await sim.goto(SIM)
const RUN = String(Date.now()).slice(-6)
async function as(phone, name) { await sim.fill('#phone', phone); await sim.fill('#name', name); await sim.dispatchEvent('#phone', 'change'); await sim.waitForTimeout(400) }
async function say(t) { await sim.fill('#t', t); await sim.press('#t', 'Enter') }
async function tap(t) { await sim.locator('#chat .btns button', { hasText: t }).last().click() }
async function bot(re, ms = 12000) { try { await sim.locator('#chat .msg.out', { hasText: re }).last().waitFor({ timeout: ms }); return true } catch { return false } }
const menuBtns = () => sim.locator('#chat .msg.out').last().locator('.btns button').allInnerTexts()

console.log('\nOlder bot paths (English)')
await as('9197711' + RUN, 'Regress EN')
await say('hi'); await bot(/preferred language/i); await tap('English'); await bot(/choose one of the options/i)
await tap('Get Custom Made')
check('Get Custom Made → asks jewellery category', await bot(/jewellery category/i))
await as('9197713' + RUN, 'Regress EXEC')
await say('hi'); await bot(/preferred language/i); await tap('English'); await bot(/choose one of the options/i)
await tap('Talk to Executive')
check('Talk to Executive → asks how they heard about us (once)', await bot(/how did you hear about us/i))
await tap('Visited our store')
check('Source answer → executive will connect', await bot(/executive will connect/i))

console.log('\nGujarati customer')
await as('9197712' + RUN, 'Regress GU')
await say('hi'); await bot(/preferred language/i)
const langs = await menuBtns()
await tap(langs.find((t) => /ગુજ|guj/i.test(t)) ?? langs[2])
await sim.waitForTimeout(2500)
const gm = await menuBtns()
check(`Gujarati menu shown (${gm.join(' | ')})`, gm.length >= 3)
await tap(gm.find((t) => /rate|ભાવ/i.test(t)) ?? gm[2])
check('Gujarati rates reply with 22K gold, silver 999 and the GST note', await bot(/આજના rates.*22K Gold.*Silver 999.*અંદાજિત.*GST/s))
check('Gujarati gold alert offer', await bot(/rate updates/i))

console.log('\nAgent replies from the CRM inbox')
const crm = await ctx.newPage()
crm.on('pageerror', (e) => errors.push('CRM ' + e.message))
crm.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push('CRM console: ' + m.text().slice(0, 160)) })
await crm.goto(APP + '/login')
await crm.fill('input[type=email]', 'owner@pj.local'); await crm.fill('input[type=password]', 'Test@12345'); await crm.click('button[type=submit]')
await crm.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30000 })
await crm.goto(APP + '/inbox'); await crm.waitForTimeout(3000)
await crm.getByText('Regress EN').first().click(); await crm.waitForTimeout(2500)
const m0 = mark()
await crm.getByPlaceholder(/Type a message/).fill('Hello from the shop ' + RUN)
await crm.getByPlaceholder(/Type a message/).press('Enter'); await crm.waitForTimeout(3000)
check('agent text reply is sent to WhatsApp', since(m0).some((c) => c.body?.text?.body?.includes('Hello from the shop ' + RUN)))
await as('9197711' + RUN, 'Regress EN'); await sim.waitForTimeout(1500)
check('reply appears in the simulator', await bot(new RegExp('Hello from the shop ' + RUN)))

console.log('\nEvery CRM page loads without errors')
for (const p of ['/dashboard', '/inbox', '/contacts', '/pipelines', '/broadcasts', '/broadcasts/new', '/automations', '/flows', '/settings',
  '/settings?tab=marketing', '/settings?tab=whatsapp', '/settings?tab=team']) {
  const before = errors.length
  const r = await crm.goto(APP + p); await crm.waitForTimeout(2500)
  const txt = await crm.locator('body').innerText()
  check(`${p} (${r?.status()})`, r?.ok() && !/Application error|Unhandled Runtime Error|500/.test(txt.slice(0, 400)) && errors.length === before, errors.slice(before).join(' | '))
}
console.log(`\nbrowser errors: ${errors.length ? errors.join(' || ') : 'none'}`)
console.log(`${pass} passed, ${fail} failed`)
await browser.close()
process.exit(fail || errors.length ? 1 : 0)
