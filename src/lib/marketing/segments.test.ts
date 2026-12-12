import { describe, it, expect } from 'vitest'
import { cleanSegmentFilters, describeSegment, isEmptySegment } from './segments'

describe('cleanSegmentFilters', () => {
  it('drops empty, false, negative and NaN values; rounds months', () => {
    expect(
      cleanSegmentFilters({
        min_total_spent: 100000,
        max_total_spent: Number.NaN,
        lapsed_months: 11.6,
        purchased_within_months: -1,
        birthday_this_month: true,
        anniversary_this_month: false,
        city: '  ',
        preferred_metal: ' gold ',
      }),
    ).toEqual({
      min_total_spent: 100000,
      lapsed_months: 12,
      birthday_this_month: true,
      preferred_metal: 'gold',
    })
  })

  it('an empty segment matches everyone', () => {
    expect(isEmptySegment({})).toBe(true)
    expect(isEmptySegment({ city: '' })).toBe(true)
    expect(isEmptySegment({ opted_in_only: true })).toBe(false)
  })
})

describe('describeSegment', () => {
  it('summarises conditions', () => {
    expect(describeSegment({ min_total_spent: 100000, birthday_this_month: true })).toBe(
      'spent ≥ ₹1,00,000 · birthday this month',
    )
    expect(describeSegment({})).toBe('all contacts')
    expect(describeSegment({ purchase_category: ' bridal, coin ' })).toBe('bought bridal, coin')
    expect(cleanSegmentFilters({ purchase_category: '  ' })).toEqual({})
  })
})
