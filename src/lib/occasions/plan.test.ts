import { describe, expect, it } from 'vitest'
import { birthdayMonthDay } from '@/lib/birthday-wishes/plan'
import {
  ageTurning,
  anniversaryMonthDay,
  buildOccasionRows,
  daysBetween,
  daysLabel,
  monthOffset,
  nextOccurrence,
  occasionForRange,
  occurrenceInYear,
} from './plan'

describe('dates', () => {
  it('counts days between dates', () => {
    expect(daysBetween('2026-12-23', '2026-12-23')).toBe(0)
    expect(daysBetween('2026-12-23', '2027-01-16')).toBe(24)
    expect(daysBetween('2026-12-23', '2026-12-20')).toBe(-3)
  })
  it('moves 29 February to the 28th in a normal year', () => {
    expect(occurrenceInYear({ month: 2, day: 29 }, 2027)).toBe('2027-02-28')
    expect(occurrenceInYear({ month: 2, day: 29 }, 2028)).toBe('2028-02-29')
  })
  it('finds the next time an occasion happens', () => {
    expect(nextOccurrence({ month: 12, day: 23 }, '2026-12-23')).toBe('2026-12-23')
    expect(nextOccurrence({ month: 12, day: 22 }, '2026-12-23')).toBe('2027-12-22')
    expect(nextOccurrence({ month: 1, day: 16 }, '2026-12-23')).toBe('2027-01-16')
  })
  it('rolls months over the year end', () => {
    expect(monthOffset('2026-12-23', 0)).toEqual({ year: 2026, month: 12 })
    expect(monthOffset('2026-12-23', 1)).toEqual({ year: 2027, month: 1 })
  })
})

describe('occasionForRange', () => {
  const today = '2026-12-23'
  it('today', () => {
    expect(occasionForRange({ month: 12, day: 23 }, today, 'today')).toEqual({ date: '2026-12-23', days: 0 })
    expect(occasionForRange({ month: 12, day: 24 }, today, 'today')).toBeNull()
  })
  it('next 7 days includes today and day 7, not day 8, and crosses the new year', () => {
    expect(occasionForRange({ month: 12, day: 30 }, today, 'week')?.days).toBe(7)
    expect(occasionForRange({ month: 12, day: 31 }, today, 'week')).toBeNull()
    expect(occasionForRange({ month: 1, day: 1 }, '2026-12-28', 'week')).toEqual({ date: '2027-01-01', days: 4 })
  })
  it('this month keeps days that already passed, as negative', () => {
    expect(occasionForRange({ month: 12, day: 5 }, today, 'month')).toEqual({ date: '2026-12-05', days: -18 })
    expect(occasionForRange({ month: 12, day: 31 }, today, 'month')?.days).toBe(8)
    expect(occasionForRange({ month: 1, day: 5 }, today, 'month')).toBeNull()
  })
  it('next month', () => {
    expect(occasionForRange({ month: 1, day: 16 }, today, 'next_month')).toEqual({ date: '2027-01-16', days: 24 })
    expect(occasionForRange({ month: 12, day: 16 }, today, 'next_month')).toBeNull()
  })
})

describe('labels and ages', () => {
  it('describes how far away it is', () => {
    expect(daysLabel(0)).toBe('Today')
    expect(daysLabel(1)).toBe('Tomorrow')
    expect(daysLabel(5)).toBe('in 5 days')
    expect(daysLabel(-3)).toBe('3 days ago')
  })
  it('works out the age being turned', () => {
    expect(ageTurning(1995, '2027-01-16')).toBe(32)
    expect(ageTurning(null, '2027-01-16')).toBeNull()
    expect(ageTurning(2027, '2027-01-16')).toBeNull()
  })
  it('reads anniversary dates', () => {
    expect(anniversaryMonthDay('2015-12-20')).toEqual({ month: 12, day: 20 })
    expect(anniversaryMonthDay(null)).toBeNull()
  })
})

describe('buildOccasionRows', () => {
  const contacts = [
    { id: 'a', name: 'Asha', phone: '1', marketing_opt_in: true, birth_date: '1995-12-25', birth_year: 1995 },
    { id: 'b', name: 'Bela', phone: '2', marketing_opt_in: false, birth_date: '1990-12-24', anniversary_date: '2015-12-24' },
    { id: 'c', name: 'Chirag', phone: '3', marketing_opt_in: true, birth_date: '1980-06-01' },
    { id: 'd', name: 'Disha', phone: '4', marketing_opt_in: true },
  ]
  it('lists the week soonest first, with birthdays and anniversaries', () => {
    const rows = buildOccasionRows(contacts, '2026-12-23', 'week', birthdayMonthDay)
    expect(rows.map((r) => `${r.name}:${r.kind}:${r.days}`)).toEqual([
      'Bela:birthday:1',
      'Bela:anniversary:1',
      'Asha:birthday:2',
    ])
    expect(rows.find((r) => r.name === 'Asha')).toMatchObject({ turning: 31, optedIn: true })
    expect(rows.find((r) => r.kind === 'anniversary')).toMatchObject({ turning: 11 })
  })
  it('shows no years for an anniversary saved as day and month only', () => {
    const rows = buildOccasionRows(
      [{ id: 'x', name: 'Xena', phone: '9', marketing_opt_in: true, anniversary_date: '1904-12-24' }],
      '2026-12-23',
      'week',
      birthdayMonthDay,
    )
    expect(rows).toMatchObject([{ kind: 'anniversary', date: '2026-12-24', turning: null }])
  })
  it('has nothing for today when no one has an occasion', () => {
    expect(buildOccasionRows(contacts, '2026-12-23', 'today', birthdayMonthDay)).toEqual([])
  })
})
