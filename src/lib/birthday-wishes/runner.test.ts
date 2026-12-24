import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeSupabase } from '@/test-utils/fake-supabase'

const h = vi.hoisted(() => ({
  db: null as unknown as import('@/test-utils/fake-supabase').FakeSupabase,
  sends: [] as { to: string; params?: string[] }[],
  failFor: new Set<string>(),
}))

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => h.db }))
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: () => 'token' }))
vi.mock('@/lib/whatsapp/meta-api', () => ({
  sendTemplateMessage: vi.fn(
    async (a: { to: string; messageParams?: { body?: string[] } }) => {
      if (h.failFor.has(a.to)) throw new Error('(#131026) Message undeliverable')
      h.sends.push({ to: a.to, params: a.messageParams?.body })
      return { messageId: `wamid.${a.to}` }
    },
  ),
}))

import { runBirthdayWishes } from './runner'

const ACC = 'acc-1'
// 16 January 2027, 10:30 IST.
const JAN_16_1030_IST = new Date('2027-01-16T05:00:00Z')

function contact(id: string, phone: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    account_id: ACC,
    name: `Name ${id}`,
    phone,
    marketing_opt_in: true,
    birth_month: 1,
    birth_day: 16,
    birth_date: '1995-01-16',
    birthday_prompt_status: 'completed',
    ...extra,
  }
}

function seed(
  contacts: ReturnType<typeof contact>[],
  opts: {
    settings?: Record<string, unknown>
    templateStatus?: string
    templateBody?: string
    sent?: Record<string, unknown>[]
  } = {},
) {
  h.sends = []
  h.failFor = new Set()
  h.db = new FakeSupabase({
    birthday_wish_settings: [
      {
        account_id: ACC,
        enabled: true,
        template_name: 'birthday_wish',
        template_language: 'en',
        send_hour_ist: 10,
        send_minute_ist: 0,
        ...opts.settings,
      },
    ],
    whatsapp_config: [{ account_id: ACC, phone_number_id: 'pn', access_token: 'enc' }],
    message_templates: [
      {
        id: 't',
        user_id: 'u',
        account_id: ACC,
        name: 'birthday_wish',
        language: 'en',
        status: opts.templateStatus ?? 'APPROVED',
        body_text: opts.templateBody ?? 'Happy Birthday, {{1}}!',
      },
    ],
    conversations: contacts.map((c) => ({ id: `conv-${c.id}`, account_id: ACC, contact_id: c.id })),
    contacts,
    birthday_wish_sent: opts.sent ?? [],
  })
}

describe('runBirthdayWishes', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(JAN_16_1030_IST)
  })
  afterEach(() => vi.useRealTimers())

  it('wishes customers whose birthday is today, by first name, and records it', async () => {
    seed([contact('a', '919800000001'), contact('b', '919800000002', { birth_day: 17, birth_date: '1995-01-17' })])
    const result = await runBirthdayWishes()
    expect(result.error).toBeUndefined()
    expect(h.sends).toEqual([{ to: '919800000001', params: ['Name'] }])

    expect(h.db.rows('birthday_wish_sent')).toMatchObject([{ contact_id: 'a', wish_year: 2027 }])
    expect(h.db.rows('marketing_message_log')).toMatchObject([{ contact_id: 'a', kind: 'birthday' }])
    expect(h.db.rows('birthday_wish_runs')).toMatchObject([{ recipients: 1, sent: 1, failed: 0, error: null }])
    // The inbox shows the message that was sent.
    expect(h.db.rows('messages')[0]).toMatchObject({
      conversation_id: 'conv-a',
      sender_type: 'bot',
      content_type: 'template',
      content_text: 'Happy Birthday, Name!',
    })
  })

  it('never sends to customers without marketing consent, or who said no thanks', async () => {
    seed([
      contact('a', '919800000001', { marketing_opt_in: false }),
      contact('b', '919800000002', { birthday_prompt_status: 'declined' }),
      contact('c', '919800000003'),
    ])
    await runBirthdayWishes()
    expect(h.sends.map((s) => s.to)).toEqual(['919800000003'])
  })

  it('uses the full date when only birth_date is saved', async () => {
    seed([contact('a', '919800000001', { birth_month: null, birth_day: null })])
    await runBirthdayWishes()
    expect(h.sends).toHaveLength(1)
  })

  it('does not wish anyone twice in a year, but does the next year', async () => {
    seed([contact('a', '919800000001')], {
      sent: [{ account_id: ACC, contact_id: 'a', wish_year: 2027 }],
    })
    await runBirthdayWishes()
    expect(h.sends).toHaveLength(0)

    seed([contact('a', '919800000001')], {
      sent: [{ account_id: ACC, contact_id: 'a', wish_year: 2026 }],
    })
    await runBirthdayWishes()
    expect(h.sends).toHaveLength(1)
  })

  it('waits for the send time', async () => {
    seed([contact('a', '919800000001')], { settings: { send_hour_ist: 11 } })
    await runBirthdayWishes()
    expect(h.sends).toHaveLength(0)
    expect(h.db.rows('birthday_wish_runs')).toHaveLength(0)
  })

  it('does nothing when switched off', async () => {
    seed([contact('a', '919800000001')], { settings: { enabled: false } })
    const result = await runBirthdayWishes()
    expect(result.accounts).toEqual([])
    expect(h.sends).toHaveLength(0)
  })

  it('leaves a failed send unrecorded so the next run retries it', async () => {
    seed([contact('a', '919800000001'), contact('b', '919800000002')])
    h.failFor.add('919800000001')
    const first = await runBirthdayWishes()
    expect(first.accounts[0]).toMatchObject({ sent: 1, failed: 1 })
    expect(h.db.rows('birthday_wish_sent').map((r) => r.contact_id)).toEqual(['b'])

    h.failFor.clear()
    h.sends = []
    await runBirthdayWishes()
    expect(h.sends.map((s) => s.to)).toEqual(['919800000001'])
  })

  it('reports an unapproved template and sends nothing', async () => {
    seed([contact('a', '919800000001')], { templateStatus: 'PENDING' })
    const result = await runBirthdayWishes()
    expect(result.accounts[0].error).toMatch(/PENDING/)
    expect(h.sends).toHaveLength(0)
    expect(h.db.rows('birthday_wish_runs')).toMatchObject([{ sent: 0, error: expect.stringMatching(/PENDING/) }])
  })

  it('rejects a template with more than one variable', async () => {
    seed([contact('a', '919800000001')], { templateBody: 'Hi {{1}}, {{2}}' })
    const result = await runBirthdayWishes()
    expect(result.accounts[0].error).toMatch(/only have one variable/)
    expect(h.sends).toHaveLength(0)
  })

  it('wishes 29 February birthdays on 28 February in a normal year', async () => {
    vi.setSystemTime(new Date('2027-02-28T05:00:00Z'))
    seed([contact('a', '919800000001', { birth_month: 2, birth_day: 29, birth_date: '1996-02-29' })])
    await runBirthdayWishes()
    expect(h.sends).toHaveLength(1)
  })
})
