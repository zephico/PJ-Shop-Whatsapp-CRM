import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeSupabase } from '@/test-utils/fake-supabase'

const h = vi.hoisted(() => ({
  db: null as unknown as import('@/test-utils/fake-supabase').FakeSupabase,
  sentTo: [] as string[],
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () =>
    Object.assign(h.db, { auth: { getUser: async () => ({ data: { user: { id: 'u-1' } }, error: null }) } }),
}))
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => h.db }))
// The route allows 5 campaign starts per minute; these tests make more.
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: () => ({ success: true }),
  rateLimitResponse: () => new Response(null, { status: 429 }),
  RATE_LIMITS: { broadcast: { limit: 5, windowMs: 60_000 } },
}))
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: () => 'token' }))
vi.mock('@/lib/whatsapp/meta-api', () => ({
  sendTemplateMessage: vi.fn(async (a: { to: string }) => {
    h.sentTo.push(a.to)
    return { messageId: `wamid.${a.to}` }
  }),
}))

import { POST } from './route'

const ACC = 'acc-1'
const recent = new Date(Date.now() - 2 * 864e5).toISOString()
const old = new Date(Date.now() - 40 * 864e5).toISOString()

function seed(category: 'Marketing' | 'Utility', cap = 2) {
  h.sentTo = []
  h.db = new FakeSupabase({
    profiles: [{ user_id: 'u-1', account_id: ACC }],
    accounts: [{ id: ACC, marketing_monthly_cap: cap }],
    whatsapp_config: [{ account_id: ACC, phone_number_id: 'pn', access_token: 'enc' }],
    message_templates: [
      { id: 't-1', user_id: 'u-1', account_id: ACC, name: 'diwali', language: 'en', body_text: 'Hi', category },
    ],
    contacts: [
      { id: 'c-in', account_id: ACC, phone: '919800000001', marketing_opt_in: true },
      { id: 'c-out', account_id: ACC, phone: '919800000002', marketing_opt_in: false },
      { id: 'c-capped', account_id: ACC, phone: '919800000003', marketing_opt_in: true },
      { id: 'c-other-acc', account_id: 'acc-2', phone: '919800000005', marketing_opt_in: true },
    ],
    marketing_message_log: [
      { account_id: ACC, contact_id: 'c-capped', kind: 'broadcast', sent_at: recent },
      { account_id: ACC, contact_id: 'c-capped', kind: 'broadcast', sent_at: recent },
      // Old sends and gold alerts do not count toward the cap.
      { account_id: ACC, contact_id: 'c-in', kind: 'broadcast', sent_at: old },
      { account_id: ACC, contact_id: 'c-in', kind: 'gold_alert', sent_at: recent },
      { account_id: ACC, contact_id: 'c-in', kind: 'gold_alert', sent_at: recent },
    ],
  })
}

async function send(phones: string[]) {
  const res = await POST(
    new Request('http://x/api/whatsapp/broadcast', {
      method: 'POST',
      body: JSON.stringify({
        template_name: 'diwali',
        template_language: 'en',
        recipients: phones.map((phone) => ({ phone, params: [] })),
      }),
    }),
  )
  return { status: res.status, body: await res.json() }
}

const phones = ['919800000001', '919800000002', '919800000003', '919800000004', '919800000005']

describe('broadcast marketing guard', () => {
  beforeEach(() => seed('Marketing'))

  it('sends a marketing template only to opted-in contacts under the cap', async () => {
    const { status, body } = await send(phones)
    expect(status).toBe(200)
    expect(h.sentTo).toEqual(['919800000001'])
    const byPhone = Object.fromEntries(body.results.map((r: { phone: string; error?: string; status: string }) => [r.phone, r]))
    expect(byPhone['919800000001'].status).toBe('sent')
    expect(byPhone['919800000002'].error).toMatch(/not opted in/)
    expect(byPhone['919800000003'].error).toMatch(/monthly marketing limit/)
    expect(byPhone['919800000004'].error).toMatch(/not a saved contact/)
    expect(byPhone['919800000005'].error).toMatch(/not a saved contact/) // other account's contact
    expect(body.sent).toBe(1)
  })

  it('logs each marketing send so the cap counts it next time', async () => {
    await send(['919800000001'])
    const logged = h.db.rows('marketing_message_log').filter((r) => r.contact_id === 'c-in' && r.kind === 'broadcast')
    expect(logged).toHaveLength(2) // 1 old + 1 new
    seed('Marketing', 1)
    await send(['919800000001'])
    expect(h.sentTo).toEqual(['919800000001']) // old send outside the 30-day window
  })

  it('a cap of 0 blocks all marketing', async () => {
    seed('Marketing', 0)
    await send(phones)
    expect(h.sentTo).toEqual([])
  })

  it('utility templates are not restricted or logged', async () => {
    seed('Utility')
    const before = h.db.rows('marketing_message_log').length
    await send(phones)
    expect(h.sentTo).toEqual(phones)
    expect(h.db.rows('marketing_message_log')).toHaveLength(before)
  })

  it('an unknown template is treated as marketing (strict)', async () => {
    seed('Utility')
    h.db.tables.message_templates = []
    const { status } = await send(phones)
    expect(status).toBe(200)
    expect(h.sentTo).toEqual(['919800000001'])
  })
})
