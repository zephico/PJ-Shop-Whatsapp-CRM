/**
 * Pure scheduling logic for gold / silver rate alerts (requirements
 * doc #08). The cron route runs at 10:30 and 11:00 AM IST; each run
 * sends to subscribers who are due and have not been alerted yet today
 * (IST), so the second run only retries those the first did not reach.
 */

export type GoldAlertFrequency = 'daily' | 'weekly' | 'big_move'

export const GOLD_ALERT_FREQUENCIES: GoldAlertFrequency[] = ['daily', 'weekly', 'big_move']

/** Who gets the daily alert: rate-alert subscribers, or every opted-in contact. */
export type GoldAlertAudience = 'subscribers' | 'all_opted_in'

export interface GoldAlertSettings {
  enabled: boolean
  template_name: string | null
  template_language: string
  big_move_threshold: number
  send_hour_ist: number
  /** Minutes past send_hour_ist, e.g. 30 for 10:30. */
  send_minute_ist?: number
  weekly_day: number
  audience?: GoldAlertAudience
  /** "Latest catalog" link for the template's URL button. */
  catalog_url?: string | null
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
  minute: number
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
    minute: ist.getUTCMinutes(),
    weekday: ist.getUTCDay(),
    dayStartUtc,
  }
}

/** True once today's daily / weekly send time (IST) has arrived. */
export function isSendTimeReached(
  settings: Pick<GoldAlertSettings, 'send_hour_ist' | 'send_minute_ist'>,
  now: IstParts,
): boolean {
  return now.hour * 60 + now.minute >= settings.send_hour_ist * 60 + (settings.send_minute_ist ?? 0)
}

/** 10, 30 → "10:30 AM". */
export function formatSendTime(hour: number, minute = 0): string {
  return `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`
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
  const scheduledWindowOpen = isSendTimeReached(settings, today)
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

/** Template variables for the short layout: date, 22K gold, silver 999. */
export const SHORT_ALERT_VARIABLES = 3

/**
 * Body variables of the gold alert template. A template with
 * FULL_ALERT_VARIABLES variables gets the date and all eight board rates
 * ({{2}} 24K … {{9}} silver 925). A template with exactly 3 variables gets
 * the short layout — {{1}} date, {{2}} 22K gold, {{3}} silver 999. Anything
 * else gets the original layout — {{1}} date, {{2}} 22K, {{3}} 24K,
 * {{4}} silver 999 — so an already-approved 4-variable template keeps
 * working.
 */
export function buildAlertTemplateParams(
  rates: AlertRates,
  now: number = Date.now(),
  variableCount: number = 4,
): string[] {
  const { date } = istParts(now)
  const [y, m, d] = date.split('-')
  const day = `${d}/${m}/${y}`
  if (variableCount === SHORT_ALERT_VARIABLES) {
    return [day, formatRate(rates.rate22k), formatRate(rates.rateSilver ?? rates.byKey?.[rateKey('silver', '999')])]
  }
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
  name: 'gold_rate_daily',
  category: 'MARKETING',
  header: "Image: today's new design (any sample jewellery photo for approval)",
  body:
    "Today's rates at Pradeep Jewellers ({{1}})\n\n" +
    ALERT_RATE_SLOTS.map((s, i) => `${s.label}: {{${i + 2}}}/g`).join('\n') +
    "\n\n✨ Above: one of our newest designs. Tap below for the full catalog." +
    '\n\nRates exclude making charges and GST.',
  buttons: ['URL "View catalog" → https://pradeepjewellers.in/{{1}}', 'Quick reply "Chat now"', 'Quick reply "Stop alerts"'],
} as const

// ---- daily campaign: design rotation and catalog link -------------

export interface CampaignDesign {
  id: string
  image_url: string
  title: string | null
  active: boolean
  last_shown_on: string | null
  created_at: string
}

/**
 * Today's design for the image header. Every send on one IST day shows
 * the same design: one already shown today wins; otherwise the active
 * design shown least recently (never-shown first, then oldest upload).
 */
export function pickDesignForDay<T extends CampaignDesign>(
  designs: T[],
  today: string,
): T | null {
  const active = designs.filter((d) => d.active && d.image_url)
  const shownToday = active.find((d) => d.last_shown_on === today)
  if (shownToday) return shownToday
  return (
    [...active].sort((a, b) => {
      if (a.last_shown_on !== b.last_shown_on) {
        if (a.last_shown_on == null) return -1
        if (b.last_shown_on == null) return 1
        return a.last_shown_on < b.last_shown_on ? -1 : 1
      }
      return a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0
    })[0] ?? null
  )
}

/**
 * Send-time values for URL buttons with a {{1}} suffix. Meta fixes the
 * button's base URL at approval ("https://shop.in/{{1}}"), so the
 * catalog link must start with that base; the rest becomes the suffix.
 */
export function catalogButtonParams(
  buttons: ReadonlyArray<{ type: string; url?: string; example?: string }> | null | undefined,
  catalogUrl: string | null | undefined,
): Record<number, string> {
  const out: Record<number, string> = {}
  ;(buttons ?? []).forEach((b, i) => {
    if (b.type !== 'URL' || !b.url || !b.url.includes('{{1}}')) return
    const base = b.url.slice(0, b.url.indexOf('{{1}}'))
    const link = catalogUrl?.trim()
    if (!link) {
      // No catalog set: fall back to the approval example, if any.
      const example = b.example?.trim()
      const suffix = example?.startsWith(base) ? example.slice(base.length) : example
      if (!suffix) {
        throw new Error('The template has a catalog link button — set the catalog link in Settings')
      }
      out[i] = suffix
      return
    }
    if (!link.startsWith(base)) {
      throw new Error(`Catalog link must start with ${base} (the button URL approved by Meta)`)
    }
    const suffix = link.slice(base.length)
    if (!suffix) throw new Error(`Catalog link needs a page after ${base}`)
    out[i] = suffix
  })
  return out
}

// ---- "what is today's rate?" typed by a customer ------------------

const RATE_WORD = /\b(rates?|bhaa?v|bhaw|bhavo)\b|भाव|रेट|ભાવ|રેટ/
/** "price" also asks about products ("price of this necklace"), so it needs more context. */
const PRICE_WORD = /\b(prices?|daam)\b|दाम|कीमत|કિંમત/
const METAL_WORD =
  /\b(gold|silver|sona|sone|sonu|sonum|chandi|chaandi|22k|24k|18k|22 ?kt|24 ?kt|22 ?carat|24 ?carat)\b|सोना|सोने|सोन|चांदी|चाँदी|સોના|સોનું|સોનુ|ચાંદી/
const TODAY_WORD = /\b(today'?s?|aaj|aj|todays|current|latest)\b|आज|આજ/
const BARE_RATE = /^(rates?|bhaa?v|today'?s? rates?|भाव|रेट|ભાવ|રેટ)[\s?!.]*$/

/**
 * True when a short typed message asks for today's gold / silver rate,
 * in English, Hinglish, Hindi or Gujarati. Long messages are left to
 * staff (they are usually specific enquiries, not a rate check).
 */
export function isRateQuestion(text: string | null | undefined): boolean {
  const t = (text ?? '').toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, ' ').trim()
  if (!t || t.length > 80) return false
  if (BARE_RATE.test(t)) return true
  if (RATE_WORD.test(t)) return METAL_WORD.test(t) || TODAY_WORD.test(t)
  if (PRICE_WORD.test(t) && METAL_WORD.test(t)) {
    // "gold price today", "aaj sone ka daam" — but not "price of this gold ring".
    return TODAY_WORD.test(t) || t.split(' ').length <= 3
  }
  return false
}

/** Reply language from the script of the message, for contacts with no language yet. */
export function languageFromScript(text: string | null | undefined): 'en' | 'hi' | 'gu' {
  const t = text ?? ''
  if (/[\u0A80-\u0AFF]/.test(t)) return 'gu'
  if (/[\u0900-\u097F]/.test(t)) return 'hi'
  return 'en'
}
