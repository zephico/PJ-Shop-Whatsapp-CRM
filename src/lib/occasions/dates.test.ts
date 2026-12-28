import { describe, expect, it } from 'vitest'
import { ANNIVERSARY_UNKNOWN_YEAR, dayMonthToDate, hasAnniversaryYear, parseDayMonth } from './dates'

describe('parseDayMonth', () => {
  it('reads day and month in the usual ways', () => {
    expect(parseDayMonth('21/11')).toEqual({ month: 11, day: 21 })
    expect(parseDayMonth('5/3')).toEqual({ month: 3, day: 5 })
    expect(parseDayMonth('05-03')).toEqual({ month: 3, day: 5 })
    expect(parseDayMonth('21 November')).toEqual({ month: 11, day: 21 })
    expect(parseDayMonth('21 nov')).toEqual({ month: 11, day: 21 })
    expect(parseDayMonth('Nov 21')).toEqual({ month: 11, day: 21 })
  })
  it('accepts 29 February', () => {
    expect(parseDayMonth('29/02')).toEqual({ month: 2, day: 29 })
  })
  it('rejects impossible or unclear input', () => {
    expect(parseDayMonth('31/02')).toBeNull()
    expect(parseDayMonth('32/01')).toBeNull()
    expect(parseDayMonth('13/13')).toBeNull()
    expect(parseDayMonth('soon')).toBeNull()
    expect(parseDayMonth('')).toBeNull()
  })
  it('leaves full dates to the date-with-year parser', () => {
    expect(parseDayMonth('21/11/2015')).toBeNull()
  })
})

describe('stored anniversary', () => {
  it('uses a placeholder year that is a valid leap year', () => {
    expect(dayMonthToDate({ month: 2, day: 29 })).toBe(`${ANNIVERSARY_UNKNOWN_YEAR}-02-29`)
    expect(dayMonthToDate({ month: 11, day: 21 })).toBe('1904-11-21')
  })
  it('knows whether a real wedding year was given', () => {
    expect(hasAnniversaryYear('2015-11-21')).toBe(true)
    expect(hasAnniversaryYear('1904-11-21')).toBe(false)
    expect(hasAnniversaryYear(null)).toBe(false)
  })
})
