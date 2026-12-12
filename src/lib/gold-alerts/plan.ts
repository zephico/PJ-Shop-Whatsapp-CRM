/**
 * Pure scheduling logic for gold / silver rate alerts (requirements
 * doc #08). The cron route runs every ~15 minutes; each run sends to
 * subscribers who are due and have not been alerted yet today (IST),
 * so a run that stops early is simply finished by the next one.
 */

export type GoldAlertFrequency = 'daily' | 'weekly' | 'big_move'

export const GOLD_ALERT_FREQUENCIES: GoldAlertFrequency[] = ['daily', 'weekly', 'big_move']

export interface GoldAlertSettings {
  enabled: boolean
  template_name: string | null
  template_language: string
  big_move_threshold: number
  send_hour_ist: number
  weekly_day: number
}

export interface SubscriptionForPlan {
  id: string
  frequency: GoldAlertFrequency
  last_alert_at: string | null
  last_alert_rate_22k: number | null
}

export interface IstParts {
  /** yyyy-mm-dd in Asia/Kolkata. */
  date: string
  hour: number
  /** 0 = Sunday. */
  weekday: number
  /** UTC instant of 00:00 IST today, ISO string. */
  dayStartUtc: string
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000

export function istParts(now: number = Date.now()): IstParts {
  const ist = new Date(now + IST_OFFSET_MS)
  const y = ist.getUTCFullYear()
  const m = ist.getUTCMonth()
  const d = ist.getUTCDate()
  const dayStartUtc = new Date(Date.UTC(y, m, d) - IST_OFFSET_MS).toISOString()
  return {
    date: `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
    hour: ist.getUTCHours(),
    weekday: ist.getUTCDay(),
    dayStartUtc,
  }
}

export function isBigMove(
  baseline: number | null | undefined,
  current: number | null | undefined,
  threshold: number,
): boolean {
  if (baseline == null || current == null) return false
  if (!Number.isFinite(baseline) || !Number.isFinite(current)) return false
  return Math.abs(current - baseline) >= threshold
}

function alertedToday(lastAlertAt: string | null, today: IstParts): boolean {
  if (!lastAlertAt) return false
  return Date.parse(lastAlertAt) >= Date.parse(today.dayStartUtc)
}

/**
 * Which subscriptions are due right now, and why. A contact gets at
 * most one alert per IST day whatever their frequency.
 */
export function selectDueSubscriptions<T extends SubscriptionForPlan>(args: {
  settings: GoldAlertSettings
  subscriptions: T[]
  current22k: number | null
  now?: number
}): Array<{ subscription: T; kind: GoldAlertFrequency }> {
  const { settings, subscriptions, current22k } = args
  if (!settings.enabled || !settings.template_name) return []

  const today = istParts(args.now)
  const scheduledWindowOpen = today.hour >= settings.send_hour_ist
  const due: Array<{ subscription: T; kind: GoldAlertFrequency }> = []

  for (const sub of subscriptions) {
    if (alertedToday(sub.last_alert_at, today)) continue

    if (sub.frequency === 'daily') {
      if (scheduledWindowOpen) due.push({ subscription: sub, kind: 'daily' })
    } else if (sub.frequency === 'weekly') {
      if (scheduledWindowOpen && today.weekday === settings.weekly_day) {
        due.push({ subscription: sub, kind: 'weekly' })
      }
    } else if (
      // Big-move alerts go out any time of day between 8am and 9pm.
      today.hour >= 8 &&
      today.hour < 21 &&
      isBigMove(sub.last_alert_rate_22k, current22k, settings.big_move_threshold)
    ) {
      due.push({ subscription: sub, kind: 'big_move' })
    }
  }
  return due
}

/** The rates on the website board, in display order (requirements doc #08). */
export const ALERT_RATE_SLOTS = [
  { metal: 'gold', purity: '24K', label: '24K Gold' },
  { metal: 'gold', purity: '22K', label: '22K Gold' },
  { metal: 'gold', purity: '18K', label: '18K Gold' },
  { metal: 'gold', purity: '14K', label: '14K Gold' },
  { metal: 'gold', purity: '10K', label: '10K Gold' },
  { metal: 'gold', purity: '9K', label: '9K Gold' },
  { metal: 'silver', purity: '999', label: 'Silver 999' },
  { metal: 'silver', purity: '925', label: 'Silver 925' },
] as const

/** "22 KT", "22k", "22 Karat" → "22K"; "999 Fine" → "999". */
export function normalizePurity(label: string): string {
  const s = label.toUpperCase().replace(/\s+/g, '')
  const karat = s.match(/^(\d{1,2})(K|KT|KARAT|CT|CARAT)$/)
  if (karat) return `${Number(karat[1])}K`
  const fine = s.match(/^(\d{3})/)
  return fine ? fine[1] : s
}

export function rateKey(metal: string, purity: string): string {
  return `${metal.trim().toLowerCase()}:${normalizePurity(purity)}`
}

export interface AlertRates {
  rate22k: number | null
  rate24k: number | null
  rateSilver: number | null
  /** Every rate the feed returned, keyed by rateKey(metal, purity). */
  byKey?: Record<string, number>
}

function formatRate(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return 'N/A'
  return `₹${value.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`
}

/** Highest {{n}} in a template body (0 when it has no variables). */
export function countTemplateVariables(body: string | null | undefined): number {
  let max = 0
  for (const m of (body ?? '').matchAll(/\{\{(\d+)\}\}/g)) max = Math.max(max, Number(m[1]))
  return max
}

/** Template variables for the full layout: date + every slot. */
export const FULL_ALERT_VARIABLES = 1 + ALERT_RATE_SLOTS.length

/**
 * Body variables of the gold alert template. A template with
 * FULL_ALERT_VARIABLES variables gets the date and all eight board rates
 * ({{2}} 24K … {{9}} silver 925). Anything smaller gets the original
 * layout — {{1}} date, {{2}} 22K, {{3}} 24K, {{4}} silver 999 — so an
 * already-approved 4-variable template keeps working.
 */
export function buildAlertTemplateParams(
  rates: AlertRates,
  now: number = Date.now(),
  variableCount: number = 4,
): string[] {
  const { date } = istParts(now)
  const [y, m, d] = date.split('-')
  const day = `${d}/${m}/${y}`
  if (variableCount >= FULL_ALERT_VARIABLES) {
    const byKey: Record<string, number | null | undefined> = {
      [rateKey('gold', '22K')]: rates.rate22k,
      [rateKey('gold', '24K')]: rates.rate24k,
      [rateKey('silver', '999')]: rates.rateSilver,
      ...rates.byKey,
    }
    return [day, ...ALERT_RATE_SLOTS.map((s) => formatRate(byKey[rateKey(s.metal, s.purity)]))]
  }
  return [day, formatRate(rates.rate22k), formatRate(rates.rate24k), formatRate(rates.rateSilver)]
}

/** Suggested template text shown in Settings for submission to Meta. */
export const SUGGESTED_GOLD_ALERT_TEMPLATE = {
  name: 'gold_rate_alert',
  category: 'MARKETING',
  body:
    "Today's rates at Pradeep Jewellers ({{1}})\n\n" +
    ALERT_RATE_SLOTS.map((s, i) => `${s.label}: {{${i + 2}}}/g`).join('\n') +
    '\n\nRates exclude making charges and GST.',
  buttons: ['Chat now', 'Stop alerts'],
} as const
