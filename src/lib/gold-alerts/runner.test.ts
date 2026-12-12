import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeSupabase } from '@/test-utils/fake-supabase'

const h = vi.hoisted(() => ({
  db: null as unknown as import('@/test-utils/fake-supabase').FakeSupabase,
  sends: [] as { to: string; params?: string[] }[],
  failFor: new Set<string>(),
  rates: { r22: 7100 as number | null },
}))

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => h.db }))
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: () => 'token' }))
vi.mock('@/lib/whatsapp/meta-api', () => ({
  sendTemplateMessage: vi.fn(async (a: { to: string; params?: string[] }) => {
    if (h.failFor.has(a.to)) throw new Error('(#131026) Message undeliverable')
    h.sends.push(a)
    return { messageId: `wamid.${a.to}` }
  }),
}))
vi.mock('@/lib/whatsapp/external-gold-rates', () => ({
  getLatestGoldRates: vi.fn(async () => ({
    rate22k: h.rates.r22 == null ? null : { rate_per_gram: h.rates.r22 },
    rateSilver: { rate_per_gram: 95 },
    all: [
      { metal: 'gold', purity_label: '24K', rate_per_gram: 7745 },
      { metal: 'gold', purity_label: '18 KT', rate_per_gram: 5810 },
      { metal: 'silver', purity_label: '925', rate_per_gram: 88 },
    ],
  })),
}))

import { runGoldRateAlerts, sendTestGoldAlert } from './runner'

const ACC = 'acc-1'
// Monday 2026-12-14, 11:00 IST.
const MON_11_IST = new Date('2026-12-14T05:30:00Z')

function sub(id: string, phone: string, frequency: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    account_id: ACC,
    contact_id: `c-${id}`,
    frequency,
    active: true,
    last_alert_at: null,
    last_alert_rate_22k: 7000,
    contacts: { id: `c-${id}`, phone, marketing_opt_in: true },
    ...extra,
  }
}

function seed(subs: ReturnType<typeof sub>[], settings: Record<string, unknown> = {}, templateStatus = 'APPROVED') {
  h.sends = []
  h.failFor = new Set()
  h.rates.r22 = 7100
  h.db = new FakeSupabase({
    gold_rate_alert_settings: [
      {
        account_id: ACC,
        enabled: true,
        template_name: 'gold_rate_alert',
        template_language: 'en',
        big_move_threshold: '100',
        send_hour_ist: 10,
        weekly_day: 1,
        ...settings,
      },
    ],
    whatsapp_config: [{ account_id: ACC, phone_number_id: 'pn', access_token: 'enc' }],
    message_templates: [
      {
        id: 't',
        user_id: 'u',
        account_id: ACC,
        name: 'gold_rate_alert',
        language: 'en',
        status: templateStatus,
        body_text: 'Rates ({{1}}) 22K {{2}} 24K {{3}} Silver {{4}}',
      },
    ],
    conversations: [{ id: 'conv-a', account_id: ACC, contact_id: 'c-a' }],
    contacts: [{ id: 'c-a', account_id: ACC, phone: '919800000001' }],
    gold_rate_subscriptions: subs,
  })
}

describe('runGoldRateAlerts', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(MON_11_IST)
  })
  afterEach(() => vi.useRealTimers())

  it('sends due alerts with formatted rates and records everything', async () => {
    seed([
      sub('a', '919800000001', 'daily'),
      sub('b', '919800000002', 'weekly'),
      sub('c', '919800000003', 'big_move'),
      sub('d', '919800000004', 'big_move', { last_alert_rate_22k: 7050 }), // moved 50 < 100
    ])
    const result = await runGoldRateAlerts()
    expect(result.error).toBeUndefined()
    expect(h.sends.map((s) => s.to).sort()).toEqual(['919800000001', '919800000002', '919800000003'])
    expect(h.sends[0].params).toEqual(['14/12/2026', '₹7,100', '₹7,745', '₹95'])

    const subs = h.db.rows('gold_rate_subscriptions')
    expect(subs.find((s) => s.id === 'c')!.last_alert_rate_22k).toBe(7100) // new baseline
    expect(subs.find((s) => s.id === 'd')!.last_alert_at).toBeNull()

    expect(h.db.rows('marketing_message_log').every((r) => r.kind === 'gold_alert')).toBe(true)
    expect(h.db.rows('marketing_message_log')).toHaveLength(3)
    expect(h.db.rows('gold_rate_alert_runs').map((r) => r.kind).sort()).toEqual(['big_move', 'daily', 'weekly'])
    // Inbox gets the rendered message for the contact with a conversation.
    const msg = h.db.rows('messages')[0]
    expect(msg).toMatchObject({ conversation_id: 'conv-a', sender_type: 'bot', content_type: 'template' })
    expect(msg.content_text).toBe('Rates (14/12/2026) 22K ₹7,100 24K ₹7,745 Silver ₹95')
  })

  it('a second run the same day sends nothing (no duplicates)', async () => {
    seed([sub('a', '919800000001', 'daily')])
    await runGoldRateAlerts()
    await runGoldRateAlerts()
    expect(h.sends).toHaveLength(1)
  })

  it('skips contacts that are no longer opted in', async () => {
    seed([sub('a', '919800000001', 'daily', { contacts: { id: 'c-a', phone: '919800000001', marketing_opt_in: false } })])
    await runGoldRateAlerts()
    expect(h.sends).toHaveLength(0)
  })

  it('records failures and retries them on the next run', async () => {
    seed([sub('a', '919800000001', 'daily'), sub('b', '919800000002', 'daily')])
    h.failFor.add('919800000002')
    await runGoldRateAlerts()
    const run = h.db.rows('gold_rate_alert_runs')[0]
    expect(run).toMatchObject({ kind: 'daily', recipients: 2, sent: 1, failed: 1 })
    h.failFor.clear()
    await runGoldRateAlerts()
    expect(h.sends.map((s) => s.to)).toEqual(['919800000001', '919800000002'])
  })

  it('refuses to send with a template that is not approved', async () => {
    seed([sub('a', '919800000001', 'daily')], {}, 'PENDING')
    const result = await runGoldRateAlerts()
    expect(h.sends).toHaveLength(0)
    expect(result.accounts[0].error).toMatch(/PENDING/)
    expect(h.db.rows('gold_rate_alert_runs')[0].error).toMatch(/not Approved/)
  })

  it('does nothing when alerts are disabled', async () => {
    seed([sub('a', '919800000001', 'daily')], { enabled: false })
    expect(await runGoldRateAlerts()).toEqual({ accounts: [] })
    expect(h.sends).toHaveLength(0)
  })

  it('a template with 9 variables gets all eight board rates', async () => {
    seed([sub('a', '919800000001', 'daily')])
    const tpl = h.db.rows('message_templates')[0] as { body_text: string }
    tpl.body_text =
      'Rates ({{1}}) 24K {{2}} 22K {{3}} 18K {{4}} 14K {{5}} 10K {{6}} 9K {{7}} S999 {{8}} S925 {{9}}'
    vi.setSystemTime(MON_11_IST)
    await runGoldRateAlerts()
    expect(h.sends[0].params).toEqual([
      '14/12/2026', '₹7,745', '₹7,100', '₹5,810', 'N/A', 'N/A', 'N/A', '₹95', '₹88',
    ])
  })

  it('test send ignores schedule and subscription', async () => {
    seed([])
    const r = await sendTestGoldAlert({ accountId: ACC, contactId: 'c-a' })
    expect(r.messageId).toBe('wamid.919800000001')
    expect(h.db.rows('gold_rate_alert_runs')[0]).toMatchObject({ kind: 'test', sent: 1 })
  })
})
