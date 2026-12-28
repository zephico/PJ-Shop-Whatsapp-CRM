import { isValid, parse } from 'date-fns'

/**
 * The anniversary is kept in contacts.anniversary_date, a full date. When a
 * customer gives only the day and month, this year is stored with it. It is
 * a leap year so 29 February is a valid date, and it means "year not given":
 * the app never shows an age or "N years" for it.
 */
export const ANNIVERSARY_UNKNOWN_YEAR = 1904

/** True when the saved anniversary has a real wedding year. */
export function hasAnniversaryYear(date: string | null | undefined): boolean {
  return Boolean(date) && Number(date!.slice(0, 4)) !== ANNIVERSARY_UNKNOWN_YEAR
}

const DAY_MONTH_FORMATS = ['dd/MM', 'd/M', 'dd-MM', 'd-M', 'd MMMM', 'dd MMMM', 'd MMM', 'dd MMM', 'MMMM d', 'MMM d']

/**
 * "21/11", "21-11", "21 November", "Nov 21" → { month: 11, day: 21 }.
 * Null for anything else, including impossible days such as 31/02.
 */
export function parseDayMonth(input: string): { month: number; day: number } | null {
  const text = input.trim().replace(/\s+/g, ' ')
  if (!text || /\d{3,}/.test(text)) return null
  const reference = new Date(ANNIVERSARY_UNKNOWN_YEAR, 0, 1)
  for (const pattern of DAY_MONTH_FORMATS) {
    const parsed = parse(text, pattern, reference)
    if (isValid(parsed)) return { month: parsed.getMonth() + 1, day: parsed.getDate() }
  }
  return null
}

/** The anniversary as a stored date for a day and month. */
export function dayMonthToDate(md: { month: number; day: number }): string {
  return `${ANNIVERSARY_UNKNOWN_YEAR}-${String(md.month).padStart(2, '0')}-${String(md.day).padStart(2, '0')}`
}
