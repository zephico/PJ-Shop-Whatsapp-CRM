import { describe, it, expect } from 'vitest'
import {
  buildAlertTemplateParams,
  countTemplateVariables,
  normalizePurity,
  SUGGESTED_GOLD_ALERT_TEMPLATE,
  isBigMove,
  istParts,
  selectDueSubscriptions,
  type GoldAlertSettings,
  type SubscriptionForPlan,
} from './plan'

const settings: GoldAlertSettings = {
  enabled: true,
  template_name: 'gold_rate_alert',
  template_language: 'en',
  big_move_threshold: 100,
  send_hour_ist: 10,
  weekly_day: 1, // Monday
}

// 2026-12-14 is a Monday. 05:30 UTC = 11:00 IST.
const MON_11_IST = Date.parse('2026-12-14T05:30:00Z')
const MON_09_IST = Date.parse('2026-12-14T03:30:00Z')
const TUE_11_IST = Date.parse('2026-12-15T05:30:00Z')
const MON_2230_IST = Date.parse('2026-12-14T17:00:00Z')

function sub(p: Partial<SubscriptionForPlan> & { frequency: SubscriptionForPlan['frequency'] }): SubscriptionForPlan {
  return { id: p.frequency, last_alert_at: null, last_alert_rate_22k: null, ...p }
}

describe('istParts', () => {
  it('converts to India time including date rollover', () => {
    const p = istParts(Date.parse('2026-12-14T20:00:00Z')) // 01:30 IST on the 15th
    expect(p.date).toBe('2026-12-15')
    expect(p.hour).toBe(1)
    expect(p.weekday).toBe(2)
    expect(p.dayStartUtc).toBe('2026-12-14T18:30:00.000Z')
  })
})

describe('isBigMove', () => {
  it('fires at or above the threshold, up or down', () => {
    expect(isBigMove(7000, 7100, 100)).toBe(true)
    expect(isBigMove(7000, 6899, 100)).toBe(true)
    expect(isBigMove(7000, 7099.99, 100)).toBe(false)
  })
  it('never fires without a baseline or current rate', () => {
    expect(isBigMove(null, 7200, 100)).toBe(false)
    expect(isBigMove(7000, null, 100)).toBe(false)
    expect(isBigMove(Number.NaN, 7200, 100)).toBe(false)
  })
})

describe('selectDueSubscriptions', () => {
  const subs = [
    sub({ frequency: 'daily' }),
    sub({ frequency: 'weekly' }),
    sub({ frequency: 'big_move', last_alert_rate_22k: 7000 }),
  ]

  it('sends nothing when disabled or without a template', () => {
    expect(selectDueSubscriptions({ settings: { ...settings, enabled: false }, subscriptions: subs, current22k: 7500, now: MON_11_IST })).toEqual([])
    expect(selectDueSubscriptions({ settings: { ...settings, template_name: null }, subscriptions: subs, current22k: 7500, now: MON_11_IST })).toEqual([])
  })

  it('on the weekly day after send hour: daily + weekly + big move', () => {
    const due = selectDueSubscriptions({ settings, subscriptions: subs, current22k: 7150, now: MON_11_IST })
    expect(due.map((d) => d.kind).sort()).toEqual(['big_move', 'daily', 'weekly'])
  })

  it('before the send hour: only big moves', () => {
    const due = selectDueSubscriptions({ settings, subscriptions: subs, current22k: 7150, now: MON_09_IST })
    expect(due.map((d) => d.kind)).toEqual(['big_move'])
  })

  it('weekly subscribers wait for their day', () => {
    const due = selectDueSubscriptions({ settings, subscriptions: subs, current22k: 7000, now: TUE_11_IST })
    expect(due.map((d) => d.kind)).toEqual(['daily'])
  })

  it('no big-move alerts late at night', () => {
    const due = selectDueSubscriptions({ settings, subscriptions: subs, current22k: 7500, now: MON_2230_IST })
    expect(due.map((d) => d.kind)).not.toContain('big_move')
  })

  it('at most one alert per contact per IST day', () => {
    const alreadySent = [
      sub({ frequency: 'daily', last_alert_at: '2026-12-14T04:00:00Z' }), // 09:30 IST same day
      sub({ frequency: 'big_move', last_alert_rate_22k: 7000, last_alert_at: '2026-12-14T04:00:00Z' }),
    ]
    expect(selectDueSubscriptions({ settings, subscriptions: alreadySent, current22k: 7500, now: MON_11_IST })).toEqual([])
  })

  it('an alert sent yesterday does not block today', () => {
    const yesterday = [sub({ frequency: 'daily', last_alert_at: '2026-12-13T05:00:00Z' })]
    expect(selectDueSubscriptions({ settings, subscriptions: yesterday, current22k: 7000, now: MON_11_IST })).toHaveLength(1)
  })
})

describe('buildAlertTemplateParams', () => {
  it('formats date and INR rates, N/A when missing', () => {
    expect(
      buildAlertTemplateParams({ rate22k: 7125.5, rate24k: 7772, rateSilver: null }, MON_11_IST),
    ).toEqual(['14/12/2026', '₹7,125.5', '₹7,772', 'N/A'])
  })
})

describe('full board layout (doc #08)', () => {
  it('9-variable templates get date + 24K, 22K, 18K, 14K, 10K, 9K, silver 999, 925', () => {
    expect(
      buildAlertTemplateParams(
        {
          rate22k: 7100,
          rate24k: 7745,
          rateSilver: 95,
          byKey: { 'gold:18K': 5810, 'gold:14K': 4520, 'gold:10K': 3230, 'gold:9K': 2900, 'silver:925': 88 },
        },
        MON_11_IST,
        9,
      ),
    ).toEqual(['14/12/2026', '₹7,745', '₹7,100', '₹5,810', '₹4,520', '₹3,230', '₹2,900', '₹95', '₹88'])
  })

  it('older 4-variable templates keep the original layout', () => {
    expect(
      buildAlertTemplateParams({ rate22k: 7100, rate24k: 7745, rateSilver: 95, byKey: { 'gold:18K': 5810 } }, MON_11_IST, 4),
    ).toEqual(['14/12/2026', '₹7,100', '₹7,745', '₹95'])
  })

  it('normalizes purity labels from the feed', () => {
    expect(['22K', '22 KT', '22k', '22 Karat', '09K'].map(normalizePurity)).toEqual(['22K', '22K', '22K', '22K', '9K'])
    expect(['999', '999 Fine', '925'].map(normalizePurity)).toEqual(['999', '999', '925'])
  })

  it('suggested template uses all 9 variables and the GST line', () => {
    expect(countTemplateVariables(SUGGESTED_GOLD_ALERT_TEMPLATE.body)).toBe(9)
    expect(SUGGESTED_GOLD_ALERT_TEMPLATE.body).toContain('18K Gold: {{4}}/g')
    expect(SUGGESTED_GOLD_ALERT_TEMPLATE.body).toContain('Silver 925: {{9}}/g')
    expect(SUGGESTED_GOLD_ALERT_TEMPLATE.body).toContain('Rates exclude making charges and GST.')
  })
})
