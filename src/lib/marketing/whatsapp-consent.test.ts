import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeSupabase } from '@/test-utils/fake-supabase'

const h = vi.hoisted(() => ({
  db: null as unknown as import('@/test-utils/fake-supabase').FakeSupabase,
  sentText: [] as string[],
  sentButtons: [] as { bodyText: string; buttons: { id: string; title: string }[] }[],
}))

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => h.db }))
vi.mock('@/lib/flows/meta-send', () => ({
  engineSendText: vi.fn(async (a: { text: string }) => {
    h.sentText.push(a.text)
    return { whatsapp_message_id: 'wamid.text' }
  }),
  engineSendInteractiveButtons: vi.fn(async (a: { bodyText: string; buttons: { id: string; title: string }[] }) => {
    h.sentButtons.push(a)
    return { whatsapp_message_id: 'wamid.buttons' }
  }),
}))
vi.mock('@/lib/whatsapp/external-gold-rates', () => ({
  getLatestGoldRates: vi.fn(async () => ({ rate22k: { rate_per_gram: 7100 }, rateSilver: null, all: [] })),
}))

import { handleConsentInbound, maybeAskMarketingOptIn, maybeOfferGoldAlerts } from './whatsapp-consent'

const ACC = 'acc-1'
const target = { accountId: ACC, userId: 'u-1', conversationId: 'conv-1', contactId: 'c-1' }

function seed(contact: Record<string, unknown> = {}, extra: Record<string, Record<string, unknown>[]> = {}) {
  h.db = new FakeSupabase({
    contacts: [
      {
        id: 'c-1',
        account_id: ACC,
        preferred_language: 'en',
        marketing_opt_in: false,
        marketing_opt_out_at: null,
        marketing_prompted_at: null,
        gold_alert_prompted_at: null,
        ...contact,
      },
    ],
    ...extra,
  })
  h.sentText = []
  h.sentButtons = []
}

const contact = () => h.db.rows('contacts')[0]
const events = () => h.db.rows('contact_consent_events')
const subs = () => h.db.rows('gold_rate_subscriptions')

describe('handleConsentInbound', () => {
  beforeEach(() => seed())

  it('ignores normal messages', async () => {
    expect(await handleConsentInbound({ ...target, text: 'hi, show me rings', interactiveReplyId: null })).toBe(false)
    expect(await handleConsentInbound({ ...target, text: 'Browse', interactiveReplyId: 'MENU_BROWSE_JEWELLERY' })).toBe(false)
    expect(h.sentText).toEqual([])
    expect(events()).toEqual([])
  })

  it('STOP opts out of marketing, stops gold alerts, logs both and confirms', async () => {
    seed(
      { marketing_opt_in: true },
      { gold_rate_subscriptions: [{ id: 's-1', account_id: ACC, contact_id: 'c-1', frequency: 'daily', active: true }] },
    )
    expect(await handleConsentInbound({ ...target, text: 'STOP', interactiveReplyId: null })).toBe(true)
    expect(contact().marketing_opt_in).toBe(false)
    expect(contact().marketing_opt_out_at).toBeTruthy()
    expect(subs()[0].active).toBe(false)
    expect(events().map((e) => `${e.topic}:${e.action}:${e.source}`)).toEqual([
      'gold_alerts:opt_out:whatsapp_keyword',
      'marketing:opt_out:whatsapp_keyword',
    ])
    expect(h.sentText[0]).toMatch(/unsubscribed/)
  })

  it('replies in the customer language', async () => {
    seed({ preferred_language: 'hi', marketing_opt_in: true })
    await handleConsentInbound({ ...target, text: 'बंद करो', interactiveReplyId: null })
    expect(h.sentText[0]).toMatch(/unsubscribe कर दिया/)
  })

  it('"Stop alerts" template button stops gold alerts only', async () => {
    seed(
      { marketing_opt_in: true },
      { gold_rate_subscriptions: [{ id: 's-1', account_id: ACC, contact_id: 'c-1', frequency: 'weekly', active: true }] },
    )
    expect(await handleConsentInbound({ ...target, text: 'Stop alerts', interactiveReplyId: null })).toBe(true)
    expect(subs()[0].active).toBe(false)
    expect(contact().marketing_opt_in).toBe(true)
    expect(h.sentText[0]).toMatch(/Gold rate alerts stopped/)
  })

  it('START opts back in with the keyword source', async () => {
    seed({ marketing_opt_out_at: '2026-01-01T00:00:00Z' })
    expect(await handleConsentInbound({ ...target, text: 'start', interactiveReplyId: null })).toBe(true)
    expect(contact().marketing_opt_in).toBe(true)
    expect(contact().marketing_opt_in_source).toBe('whatsapp_keyword')
  })

  it('OPTIN_YES / OPTIN_NO buttons record the bot answer', async () => {
    await handleConsentInbound({ ...target, text: 'Yes, send offers', interactiveReplyId: 'OPTIN_YES' })
    expect(contact().marketing_opt_in).toBe(true)
    expect(contact().marketing_opt_in_source).toBe('whatsapp_bot')
    seed()
    await handleConsentInbound({ ...target, text: 'No thanks', interactiveReplyId: 'OPTIN_NO' })
    expect(contact().marketing_opt_in).toBe(false)
    expect(h.sentText[0]).toMatch(/won't send/)
  })

  it('gold alert button subscribes with the current 22K baseline and opts in', async () => {
    expect(await handleConsentInbound({ ...target, text: 'Big moves only', interactiveReplyId: 'GOLD_ALERT_BIG_MOVE' })).toBe(true)
    expect(subs()).toHaveLength(1)
    expect(subs()[0]).toMatchObject({ frequency: 'big_move', active: true, last_alert_rate_22k: 7100 })
    expect(contact().marketing_opt_in).toBe(true)
    expect(contact().marketing_opt_in_source).toBe('gold_alert_signup')
    expect(h.sentText[0]).toMatch(/big-move/)
  })

  it('changing frequency updates the same subscription', async () => {
    await handleConsentInbound({ ...target, text: 'Daily', interactiveReplyId: 'GOLD_ALERT_DAILY' })
    await handleConsentInbound({ ...target, text: 'Weekly', interactiveReplyId: 'GOLD_ALERT_WEEKLY' })
    expect(subs()).toHaveLength(1)
    expect(subs()[0].frequency).toBe('weekly')
  })
})

describe('maybeAskMarketingOptIn', () => {
  it('asks once, then never again', async () => {
    seed()
    await maybeAskMarketingOptIn(target)
    await maybeAskMarketingOptIn(target)
    expect(h.sentButtons).toHaveLength(1)
    expect(h.sentButtons[0].buttons.map((b) => b.id)).toEqual(['OPTIN_YES', 'OPTIN_NO'])
    expect(h.sentButtons[0].buttons.every((b) => b.title.length <= 20)).toBe(true)
  })

  it('does not ask opted-in or opted-out customers', async () => {
    seed({ marketing_opt_in: true })
    await maybeAskMarketingOptIn(target)
    seed({ marketing_opt_out_at: '2026-01-01T00:00:00Z' })
    await maybeAskMarketingOptIn(target)
    expect(h.sentButtons).toHaveLength(0)
  })
})

describe('maybeOfferGoldAlerts', () => {
  const enabled = { gold_rate_alert_settings: [{ account_id: ACC, enabled: true, template_name: 'gold_rate_alert', big_move_threshold: 100 }] }

  it('does nothing while alerts are disabled', async () => {
    seed()
    await maybeOfferGoldAlerts(target)
    expect(h.sentButtons).toHaveLength(0)
  })

  it('offers daily / weekly / big move, at most once per 30 days', async () => {
    seed({}, enabled)
    await maybeOfferGoldAlerts(target)
    await maybeOfferGoldAlerts(target)
    expect(h.sentButtons).toHaveLength(1)
    expect(h.sentButtons[0].buttons.map((b) => b.id)).toEqual(['GOLD_ALERT_DAILY', 'GOLD_ALERT_WEEKLY', 'GOLD_ALERT_BIG_MOVE'])
    expect(h.sentButtons[0].bodyText).toMatch(/₹100\/g/)
  })

  it('re-offers after 30 days', async () => {
    seed({ gold_alert_prompted_at: new Date(Date.now() - 31 * 864e5).toISOString() }, enabled)
    await maybeOfferGoldAlerts(target)
    expect(h.sentButtons).toHaveLength(1)
  })

  it('skips subscribers and customers who said STOP', async () => {
    seed({}, { ...enabled, gold_rate_subscriptions: [{ account_id: ACC, contact_id: 'c-1', frequency: 'daily', active: true }] })
    await maybeOfferGoldAlerts(target)
    seed({ marketing_opt_out_at: '2026-01-01T00:00:00Z' }, enabled)
    await maybeOfferGoldAlerts(target)
    expect(h.sentButtons).toHaveLength(0)
  })

  it('Hindi / Gujarati button titles fit WhatsApp 20-char limit', async () => {
    for (const lang of ['hi', 'gu', 'en']) {
      seed({ preferred_language: lang }, enabled)
      await maybeOfferGoldAlerts(target)
      await maybeAskMarketingOptIn(target)
      for (const m of h.sentButtons) for (const b of m.buttons) expect([...b.title].length).toBeLessThanOrEqual(20)
    }
  })
})

describe('daily rate invite buttons', () => {
  const tap = (label: string) =>
    handleConsentInbound({ ...target, text: label, interactiveReplyId: null, templateButtonText: label })

  it('"Yes, subscribe" creates a daily subscription and confirms the time', async () => {
    seed({}, { gold_rate_alert_settings: [{ account_id: ACC, send_hour_ist: 10, send_minute_ist: 30 }] })
    expect(await tap('Yes, subscribe')).toBe(true)
    expect(subs()[0]).toMatchObject({ frequency: 'daily', active: true, source: 'daily_rate_invite' })
    expect(contact().marketing_opt_in).toBe(true)
    expect(h.sentText[0]).toContain('daily at 10:30 AM')
  })

  it('"No thanks" records an inactive row', async () => {
    seed()
    expect(await tap('No thanks')).toBe(true)
    expect(subs()[0].active).toBe(false)
  })

  it('"No thanks" leaves an existing subscriber alone', async () => {
    seed({}, { gold_rate_subscriptions: [{ id: 's-1', account_id: ACC, contact_id: 'c-1', frequency: 'daily', active: true }] })
    expect(await tap('No thanks')).toBe(false)
    expect(subs()[0].active).toBe(true)
  })

  it('ignores the same words when typed', async () => {
    seed()
    expect(await handleConsentInbound({ ...target, text: 'No thanks', interactiveReplyId: null })).toBe(false)
  })
})
