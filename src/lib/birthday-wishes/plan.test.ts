import { describe, expect, it } from 'vitest'
import {
  birthdayMonthDay,
  birthdayTemplateProblem,
  buildBirthdayTemplateParams,
  greetingName,
  isBirthdayToday,
  isLeapYear,
  wishYear,
} from './plan'

describe('isLeapYear', () => {
  it('knows leap years', () => {
    expect(isLeapYear(2024)).toBe(true)
    expect(isLeapYear(2026)).toBe(false)
    expect(isLeapYear(1900)).toBe(false)
    expect(isLeapYear(2000)).toBe(true)
  })
})

describe('birthdayMonthDay', () => {
  it('uses the saved month and day', () => {
    expect(birthdayMonthDay({ birth_month: 1, birth_day: 16 })).toEqual({ month: 1, day: 16 })
  })
  it('falls back to the full date', () => {
    expect(birthdayMonthDay({ birth_date: '1995-01-16' })).toEqual({ month: 1, day: 16 })
  })
  it('prefers the saved parts over the date', () => {
    expect(birthdayMonthDay({ birth_month: 2, birth_day: 3, birth_date: '1995-01-16' })).toEqual({
      month: 2,
      day: 3,
    })
  })
  it('returns null when there is no usable birthday', () => {
    expect(birthdayMonthDay({})).toBeNull()
    expect(birthdayMonthDay({ birth_month: 13, birth_day: 1 })).toBeNull()
    expect(birthdayMonthDay({ birth_date: 'not a date' })).toBeNull()
  })
})

describe('isBirthdayToday', () => {
  it('matches the same month and day', () => {
    expect(isBirthdayToday({ month: 1, day: 16 }, '2027-01-16')).toBe(true)
    expect(isBirthdayToday({ month: 1, day: 16 }, '2027-01-17')).toBe(false)
    expect(isBirthdayToday({ month: 1, day: 16 }, '2027-02-16')).toBe(false)
  })
  it('wishes 29 February people on 28 February in a normal year', () => {
    expect(isBirthdayToday({ month: 2, day: 29 }, '2027-02-28')).toBe(true)
  })
  it('wishes 29 February people on 29 February in a leap year, not on the 28th', () => {
    expect(isBirthdayToday({ month: 2, day: 29 }, '2028-02-29')).toBe(true)
    expect(isBirthdayToday({ month: 2, day: 29 }, '2028-02-28')).toBe(false)
  })
  it('does not move other birthdays', () => {
    expect(isBirthdayToday({ month: 2, day: 28 }, '2027-02-28')).toBe(true)
    expect(isBirthdayToday({ month: 3, day: 1 }, '2027-02-28')).toBe(false)
  })
})

describe('wishYear', () => {
  it('reads the year from an IST date', () => {
    expect(wishYear('2027-01-16')).toBe(2027)
  })
})

describe('greetingName', () => {
  it('uses the first name', () => {
    expect(greetingName(' Asha  Shah ')).toBe('Asha')
  })
  it('falls back when there is no real name', () => {
    expect(greetingName(null)).toBe('Valued Customer')
    expect(greetingName('')).toBe('Valued Customer')
    expect(greetingName('919876543210')).toBe('Valued Customer')
    expect(greetingName('+91 98765 43210')).toBe('Valued Customer')
  })
})

describe('template variables', () => {
  it('fills {{1}} with the first name', () => {
    expect(buildBirthdayTemplateParams('Asha Shah', 1)).toEqual(['Asha'])
  })
  it('sends nothing for a template without variables', () => {
    expect(buildBirthdayTemplateParams('Asha', 0)).toEqual([])
  })
  it('rejects templates with more than one variable', () => {
    expect(birthdayTemplateProblem(1)).toBeNull()
    expect(birthdayTemplateProblem(0)).toBeNull()
    expect(birthdayTemplateProblem(2)).toMatch(/only have one variable/)
  })
})
