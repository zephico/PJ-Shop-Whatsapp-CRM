import { describe, expect, it } from 'vitest'
import {
  BOT_SOURCE_ROWS,
  SOURCE_OPTIONS,
  botSourceFromReplyId,
  isGenericSource,
  sourceLabel,
} from '@/lib/source-tracking/sources'

describe('sources', () => {
  it('labels known, custom and missing sources', () => {
    expect(sourceLabel('pradeep_jewellers_app')).toBe('Pradeep Jewellers app')
    expect(sourceLabel('summer_sale')).toBe('Summer sale')
    expect(sourceLabel(null)).toBe('Unknown')
  })

  it('treats only unknown and plain WhatsApp as generic', () => {
    expect(isGenericSource(null)).toBe(true)
    expect(isGenericSource('whatsapp')).toBe(true)
    expect(isGenericSource('instagram')).toBe(false)
  })

  it('every bot answer maps to a listed source and fits a WhatsApp list row', () => {
    const keys = new Set(SOURCE_OPTIONS.map((o) => o.key))
    for (const row of BOT_SOURCE_ROWS) {
      expect(keys.has(row.key)).toBe(true)
      for (const t of Object.values(row.title)) expect(t.length).toBeLessThanOrEqual(24)
    }
    expect(BOT_SOURCE_ROWS.length).toBeLessThanOrEqual(10)
  })

  it('finds a choice from a reply id', () => {
    expect(botSourceFromReplyId('SOURCE_WALK_IN')?.key).toBe('walk_in')
    expect(botSourceFromReplyId('MENU_GOLD_RATE')).toBeNull()
  })
})

import {
  extractRefCode,
  refLinkMessage,
  refLinkUrl,
  resolveRefCode,
} from '@/lib/source-tracking/sources'
import { parseCustomerAcquisitionFromInbound } from '@/lib/whatsapp/customer-acquisition'

describe('reference codes', () => {
  it('finds the code in the pre-filled message, however it is typed', () => {
    expect(extractRefCode('Hi! I found you through Instagram (ref:IG)')).toBe('IG')
    expect(extractRefCode('hello ref: ig')).toBe('IG')
    expect(extractRefCode('Ref-DIWALI25 please')).toBe('DIWALI25')
    expect(extractRefCode('Hi, what is the gold rate?')).toBeNull()
    expect(extractRefCode('my reference number is 5')).toBeNull()
  })

  it('built-in codes resolve, custom ones win, unknown ones do not', () => {
    expect(resolveRefCode('IG')?.source).toBe('instagram')
    expect(resolveRefCode('STORE')?.source).toBe('walk_in')
    expect(resolveRefCode('diwali25', [{ code: 'DIWALI25', source: 'newspaper_hoarding', label: 'Diwali ad' }])?.label).toBe('Diwali ad')
    expect(resolveRefCode('IG', [{ code: 'IG', source: 'facebook', label: 'x' }])?.source).toBe('facebook')
    expect(resolveRefCode('NOPE')).toBeNull()
  })

  it('builds the wa.me link with the message and code', () => {
    const link = { code: 'IG', label: 'Instagram' }
    expect(refLinkMessage(link)).toBe('Hi! I found you through Instagram (ref:IG)')
    const url = refLinkUrl('98765 43210', link)
    expect(url.startsWith('https://wa.me/919876543210?text=')).toBe(true)
    expect(decodeURIComponent(url.split('text=')[1])).toContain('(ref:IG)')
    expect(refLinkUrl('123', link)).toBe('')
  })

  it('tags the contact from the first message', () => {
    const p = parseCustomerAcquisitionFromInbound({
      inboundText: 'Hi! I found you through Instagram (ref:IG)',
      isFirstInboundMessage: true,
    })
    expect(p?.source).toBe('instagram')
    expect(p?.medium).toBe('organic_social')
    expect(p?.tracking_code).toBe('IG')
    const store = parseCustomerAcquisitionFromInbound({
      inboundText: 'Hi! I found you through Store counter QR (ref:STORE)',
      isFirstInboundMessage: true,
    })
    expect(store?.source).toBe('walk_in')
    expect(store?.medium).toBe('offline')
  })

  it('an unknown code falls back to the normal first-message source', () => {
    const p = parseCustomerAcquisitionFromInbound({
      inboundText: 'Hi (ref:ZZZ)',
      isFirstInboundMessage: true,
    })
    expect(p?.source).toBe('whatsapp')
  })
})
