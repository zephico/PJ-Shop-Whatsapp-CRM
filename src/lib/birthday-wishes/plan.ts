/**
 * Who gets a birthday wish today, and what the message says.
 * Pure functions, so the rules are easy to test.
 */

export interface MonthDay {
  month: number
  day: number
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

/**
 * A contact's birthday as month + day, from the saved parts or the full
 * date. Returns null when neither is usable.
 */
export function birthdayMonthDay(contact: {
  birth_month?: number | null
  birth_day?: number | null
  birth_date?: string | null
}): MonthDay | null {
  let month = contact.birth_month ?? null
  let day = contact.birth_day ?? null
  if ((month == null || day == null) && contact.birth_date) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(contact.birth_date)
    if (m) {
      month = Number(m[2])
      day = Number(m[3])
    }
  }
  if (!Number.isInteger(month) || !Number.isInteger(day)) return null
  if (month! < 1 || month! > 12 || day! < 1 || day! > 31) return null
  return { month: month!, day: day! }
}

/**
 * True when the birthday falls on `today` (an IST date "YYYY-MM-DD").
 * A 29 February birthday is wished on 28 February in years without one.
 */
export function isBirthdayToday(birthday: MonthDay, today: string): boolean {
  const [year, month, day] = today.split('-').map(Number)
  if (birthday.month === month && birthday.day === day) return true
  return birthday.month === 2 && birthday.day === 29 && month === 2 && day === 28 && !isLeapYear(year)
}

/** The Indian calendar year of an IST date "YYYY-MM-DD". */
export function wishYear(today: string): number {
  return Number(today.slice(0, 4))
}

/** Name used in the greeting: the first word, or a polite fallback. */
export function greetingName(name: string | null | undefined): string {
  const first = (name ?? '').trim().split(/\s+/)[0] ?? ''
  // No name saved, or the "name" is just a phone number.
  if (!first || /^[+\d][\d\s-]*$/.test(first)) return 'Valued Customer'
  return first
}

/** The birthday template may have no variables, or one: {{1}} = first name. */
export const MAX_BIRTHDAY_VARIABLES = 1

export function buildBirthdayTemplateParams(
  name: string | null | undefined,
  variableCount: number,
): string[] {
  if (variableCount <= 0) return []
  return [greetingName(name)]
}

/** What to tell the owner when the saved template can't be used. */
export function birthdayTemplateProblem(variableCount: number): string | null {
  return variableCount > MAX_BIRTHDAY_VARIABLES
    ? 'The birthday template can only have one variable: {{1}} for the customer\'s first name'
    : null
}

/** Suggested template to submit to Meta (shown in Settings). */
export const SUGGESTED_BIRTHDAY_TEMPLATE = {
  name: 'birthday_wish',
  category: 'Marketing',
  body:
    'Happy Birthday, {{1}}! 🎂\n\nWishing you a wonderful year ahead from all of us at Pradeep Jewellers.\n\nWe have a special birthday surprise waiting for you. Visit the store this month to claim it. 🎁',
}
