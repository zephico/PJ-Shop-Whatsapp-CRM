/**
 * The Occasions page: when each customer's birthday / anniversary falls,
 * how far away it is, and which tab it belongs to. Pure functions on IST
 * date strings ("YYYY-MM-DD") so they are easy to test.
 */
import { isLeapYear, type MonthDay } from '@/lib/birthday-wishes/plan'
import { hasAnniversaryYear } from './dates'

export type OccasionKind = 'birthday' | 'anniversary'
export type OccasionRange = 'today' | 'week' | 'month' | 'next_month'

export const RANGE_LABELS: Record<OccasionRange, string> = {
  today: 'Today',
  week: 'Next 7 days',
  month: 'This month',
  next_month: 'Next month',
}

const pad = (n: number) => String(n).padStart(2, '0')

function dayNumber(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000)
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from)
}

/** The date of this occasion in `year`; 29 Feb becomes 28 Feb in a normal year. */
export function occurrenceInYear(md: MonthDay, year: number): string {
  const day = md.month === 2 && md.day === 29 && !isLeapYear(year) ? 28 : md.day
  return `${year}-${pad(md.month)}-${pad(day)}`
}

/** The next time this occasion happens, today included. */
export function nextOccurrence(md: MonthDay, today: string): string {
  const year = Number(today.slice(0, 4))
  const thisYear = occurrenceInYear(md, year)
  return thisYear >= today ? thisYear : occurrenceInYear(md, year + 1)
}

/** "YYYY-MM" of the month `offset` months after the month of `today`. */
export function monthOffset(today: string, offset: number): { year: number; month: number } {
  const year = Number(today.slice(0, 4))
  const month = Number(today.slice(5, 7)) - 1 + offset
  return { year: year + Math.floor(month / 12), month: ((month % 12) + 12) % 12 + 1 }
}

/**
 * The date to show for an occasion in a tab, and how many days away it is
 * (negative = already passed this month). Null when it is not in the tab.
 */
export function occasionForRange(
  md: MonthDay,
  today: string,
  range: OccasionRange,
): { date: string; days: number } | null {
  if (range === 'today' || range === 'week') {
    const date = nextOccurrence(md, today)
    const days = daysBetween(today, date)
    return days <= (range === 'today' ? 0 : 7) ? { date, days } : null
  }
  const { year, month } = monthOffset(today, range === 'month' ? 0 : 1)
  if (md.month !== month) return null
  const date = occurrenceInYear(md, year)
  return { date, days: daysBetween(today, date) }
}

/** The age a customer turns on the occasion's date, when the birth year is known. */
export function ageTurning(birthYear: number | null | undefined, occasionDate: string): number | null {
  if (!birthYear || !Number.isInteger(birthYear)) return null
  const age = Number(occasionDate.slice(0, 4)) - birthYear
  return age > 0 && age < 130 ? age : null
}

/** "Today", "Tomorrow", "in 5 days", "3 days ago". */
export function daysLabel(days: number): string {
  if (days === 0) return 'Today'
  if (days === 1) return 'Tomorrow'
  if (days === -1) return 'Yesterday'
  return days > 0 ? `in ${days} days` : `${-days} days ago`
}

/** An anniversary date as month + day (the year is the wedding year). */
export function anniversaryMonthDay(date: string | null | undefined): MonthDay | null {
  const m = date ? /^(\d{4})-(\d{2})-(\d{2})/.exec(date) : null
  if (!m) return null
  const month = Number(m[2])
  const day = Number(m[3])
  return month >= 1 && month <= 12 && day >= 1 && day <= 31 ? { month, day } : null
}

export interface OccasionContact {
  id: string
  name: string | null
  phone: string
  marketing_opt_in: boolean
  birth_month?: number | null
  birth_day?: number | null
  birth_date?: string | null
  birth_year?: number | null
  anniversary_date?: string | null
}

export interface OccasionRow {
  key: string
  contactId: string
  name: string | null
  phone: string
  kind: OccasionKind
  /** The occasion's date this time round (YYYY-MM-DD). */
  date: string
  days: number
  /** Age being turned (birthdays) or years married (anniversaries). */
  turning: number | null
  optedIn: boolean
}

/** Turn contacts into the rows of one tab, soonest first. */
export function buildOccasionRows(
  contacts: OccasionContact[],
  today: string,
  range: OccasionRange,
  birthdayOf: (c: OccasionContact) => MonthDay | null,
): OccasionRow[] {
  const rows: OccasionRow[] = []
  for (const c of contacts) {
    const base = { contactId: c.id, name: c.name, phone: c.phone, optedIn: c.marketing_opt_in }
    const birthday = birthdayOf(c)
    const b = birthday ? occasionForRange(birthday, today, range) : null
    if (b) {
      rows.push({
        ...base,
        key: `${c.id}:birthday`,
        kind: 'birthday',
        date: b.date,
        days: b.days,
        turning: ageTurning(c.birth_year ?? (c.birth_date ? Number(c.birth_date.slice(0, 4)) : null), b.date),
      })
    }
    const anniversary = anniversaryMonthDay(c.anniversary_date)
    const a = anniversary ? occasionForRange(anniversary, today, range) : null
    if (a) {
      rows.push({
        ...base,
        key: `${c.id}:anniversary`,
        kind: 'anniversary',
        date: a.date,
        days: a.days,
        // No "N years" when the customer gave only the day and month.
        turning: hasAnniversaryYear(c.anniversary_date)
          ? ageTurning(Number(c.anniversary_date!.slice(0, 4)), a.date)
          : null,
      })
    }
  }
  return rows.sort((x, y) => x.date.localeCompare(y.date) || (x.name ?? '').localeCompare(y.name ?? ''))
}
