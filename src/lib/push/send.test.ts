import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeSupabase } from '@/test-utils/fake-supabase'

const h = vi.hoisted(() => ({
  db: null as unknown as import('@/test-utils/fake-supabase').FakeSupabase,
  sendNotification: vi.fn(),
}))

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => h.db }))
vi.mock('web-push', () => ({
  setVapidDetails: vi.fn(),
  sendNotification: h.sendNotification,
}))

import { sendPush } from './send'

const payload = { title: 't', body: 'b', url: '/inbox', tag: 'x' }
const sub = (id: string, account: string, user = 'u1') => ({
  id, account_id: account, user_id: user, endpoint: `https://push.example/${id}`, p256dh: 'p', auth: 'a',
})

beforeEach(() => {
  h.sendNotification.mockReset()
  process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = 'pub'
  process.env.VAPID_PRIVATE_KEY = 'priv'
  process.env.VAPID_SUBJECT = 'mailto:a@b.co'
  h.db = new FakeSupabase({
    push_subscriptions: [sub('1', 'A'), sub('2', 'A', 'u2'), sub('3', 'B')],
  })
})

describe('sendPush', () => {
  it('sends to every device of the account only', async () => {
    h.sendNotification.mockResolvedValue({})
    const r = await sendPush({ accountId: 'A', payload })
    expect(r).toEqual({ sent: 2, failed: 0, removed: 0 })
    const endpoints = h.sendNotification.mock.calls.map((c) => c[0].endpoint).sort()
    expect(endpoints).toEqual(['https://push.example/1', 'https://push.example/2'])
    expect(JSON.parse(h.sendNotification.mock.calls[0][1])).toEqual(payload)
  })

  it('can target one user', async () => {
    h.sendNotification.mockResolvedValue({})
    const r = await sendPush({ accountId: 'A', userId: 'u2', payload })
    expect(r.sent).toBe(1)
  })

  it('deletes subscriptions the push service says are gone', async () => {
    h.sendNotification.mockImplementation(async (s: { endpoint: string }) => {
      if (s.endpoint.endsWith('/1')) throw Object.assign(new Error('gone'), { statusCode: 410 })
    })
    const r = await sendPush({ accountId: 'A', payload })
    expect(r).toEqual({ sent: 1, failed: 0, removed: 1 })
    expect(h.db.rows('push_subscriptions').map((x) => x.id).sort()).toEqual(['2', '3'])
  })

  it('keeps subscriptions on temporary errors', async () => {
    h.sendNotification.mockRejectedValue(Object.assign(new Error('boom'), { statusCode: 500 }))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = await sendPush({ accountId: 'A', payload })
    expect(r).toEqual({ sent: 0, failed: 2, removed: 0 })
    expect(h.db.rows('push_subscriptions')).toHaveLength(3)
  })

  it('does nothing when VAPID keys are missing', async () => {
    delete process.env.VAPID_PRIVATE_KEY
    const r = await sendPush({ accountId: 'A', payload })
    expect(r).toEqual({ sent: 0, failed: 0, removed: 0 })
    expect(h.sendNotification).not.toHaveBeenCalled()
  })
})
