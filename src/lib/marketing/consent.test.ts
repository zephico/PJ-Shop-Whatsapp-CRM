import { describe, it, expect } from 'vitest'
import {
  capWindowStart,
  evaluateMarketingEligibility,
  ineligibleReasonLabel,
  isMarketingCategory,
  parseConsentKeyword,
} from './consent'

describe('parseConsentKeyword', () => {
  it('detects STOP in any case / punctuation as opt-out of everything', () => {
    for (const t of ['STOP', 'stop', ' Stop. ', 'Unsubscribe', 'stop promotions', 'STOP!']) {
      expect(parseConsentKeyword(t)).toEqual({ topic: 'all', action: 'opt_out' })
    }
  })

  it('detects Hindi and Gujarati opt-out words', () => {
    for (const t of ['बंद', 'बंद करो', 'બંધ કરો', 'રોકો']) {
      expect(parseConsentKeyword(t)).toEqual({ topic: 'all', action: 'opt_out' })
    }
  })

  it('treats "Stop alerts" (template button title) as gold-only opt-out', () => {
    expect(parseConsentKeyword('Stop alerts')).toEqual({ topic: 'gold_alerts', action: 'opt_out' })
    expect(parseConsentKeyword('STOP RATE ALERTS')).toEqual({ topic: 'gold_alerts', action: 'opt_out' })
  })

  it('detects START / SUBSCRIBE as marketing opt-in', () => {
    expect(parseConsentKeyword('START')).toEqual({ topic: 'marketing', action: 'opt_in' })
    expect(parseConsentKeyword('subscribe')).toEqual({ topic: 'marketing', action: 'opt_in' })
  })

  it('never matches STOP inside a sentence', () => {
    for (const t of [
      "please don't stop my order",
      'stop by the store tomorrow?',
      'when does the offer stop',
      'start making my ring',
      'hi',
      '',
    ]) {
      expect(parseConsentKeyword(t)).toBeNull()
    }
    expect(parseConsentKeyword(null)).toBeNull()
    expect(parseConsentKeyword(undefined)).toBeNull()
  })
})

describe('isMarketingCategory', () => {
  it('matches Marketing regardless of case', () => {
    expect(isMarketingCategory('Marketing')).toBe(true)
    expect(isMarketingCategory('MARKETING')).toBe(true)
    expect(isMarketingCategory('Utility')).toBe(false)
    expect(isMarketingCategory('Authentication')).toBe(false)
    expect(isMarketingCategory(null)).toBe(false)
  })
})

describe('evaluateMarketingEligibility', () => {
  it('rejects contacts who have not opted in, even under the cap', () => {
    expect(evaluateMarketingEligibility({ optedIn: false, sendsInWindow: 0, cap: 4 })).toEqual({
      eligible: false,
      reason: 'not_opted_in',
    })
  })

  it('rejects opted-in contacts at or over the cap', () => {
    expect(evaluateMarketingEligibility({ optedIn: true, sendsInWindow: 4, cap: 4 })).toEqual({
      eligible: false,
      reason: 'frequency_cap',
    })
    expect(evaluateMarketingEligibility({ optedIn: true, sendsInWindow: 9, cap: 4 }).eligible).toBe(false)
  })

  it('accepts opted-in contacts under the cap', () => {
    expect(evaluateMarketingEligibility({ optedIn: true, sendsInWindow: 3, cap: 4 })).toEqual({
      eligible: true,
    })
  })

  it('a cap of 0 blocks all marketing', () => {
    expect(evaluateMarketingEligibility({ optedIn: true, sendsInWindow: 0, cap: 0 }).eligible).toBe(false)
  })

  it('has readable skip labels', () => {
    expect(ineligibleReasonLabel('not_opted_in')).toMatch(/not opted in/)
    expect(ineligibleReasonLabel('frequency_cap')).toMatch(/monthly/)
  })
})

describe('capWindowStart', () => {
  it('is 30 days before now', () => {
    const now = Date.parse('2026-12-11T00:00:00Z')
    expect(capWindowStart(now)).toBe('2026-11-11T00:00:00.000Z')
  })
})
