import { describe, expect, it } from 'vitest'
import { parseSubscription } from './validate'

const good = { subscription: { endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh: 'abc', auth: 'def' } } }

describe('parseSubscription', () => {
  it('accepts a valid subscription', () => {
    expect(parseSubscription(good)).toEqual({ endpoint: 'https://fcm.googleapis.com/x', p256dh: 'abc', auth: 'def' })
  })
  it('rejects junk', () => {
    expect(parseSubscription(null)).toBeNull()
    expect(parseSubscription({})).toBeNull()
    expect(parseSubscription({ subscription: 'x' })).toBeNull()
  })
  it('rejects non-https and malformed endpoints', () => {
    expect(parseSubscription({ subscription: { ...good.subscription, endpoint: 'http://a.com' } })).toBeNull()
    expect(parseSubscription({ subscription: { ...good.subscription, endpoint: 'nope' } })).toBeNull()
  })
  it('rejects missing keys', () => {
    expect(parseSubscription({ subscription: { endpoint: good.subscription.endpoint, keys: { p256dh: 'a' } } })).toBeNull()
  })
})
