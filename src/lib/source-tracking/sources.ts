/**
 * Customer source list: one place for the labels shown in the CRM and
 * the options the bot offers in "How did you hear about us?".
 *
 * `contacts.source` stores the key. Keys that are not listed here (for
 * example a custom utm_source) still work; they show as a tidied-up
 * version of the key.
 */

export type SourceGroup = 'online' | 'offline' | 'unknown'

export type SourceMedium =
  | 'organic_social'
  | 'organic_search'
  | 'paid_social'
  | 'direct'
  | 'referral'
  | 'offline'
  | 'unknown'

export interface SourceOption {
  key: string
  label: string
  group: SourceGroup
  /** utm-style medium recorded with this source. */
  medium: SourceMedium
}

export const SOURCE_OPTIONS: SourceOption[] = [
  { key: 'pradeep_jewellers_app', label: 'Pradeep Jewellers app', group: 'online', medium: 'direct' },
  { key: 'pradeep_jewellers_website', label: 'Website', group: 'online', medium: 'direct' },
  { key: 'instagram', label: 'Instagram', group: 'online', medium: 'organic_social' },
  { key: 'facebook', label: 'Facebook', group: 'online', medium: 'organic_social' },
  { key: 'meta_ads', label: 'Meta ads', group: 'online', medium: 'paid_social' },
  { key: 'google', label: 'Google', group: 'online', medium: 'organic_search' },
  { key: 'whatsapp', label: 'WhatsApp (direct)', group: 'online', medium: 'direct' },
  { key: 'walk_in', label: 'Store walk-in', group: 'offline', medium: 'offline' },
  { key: 'referral', label: 'Friend / family referral', group: 'offline', medium: 'referral' },
  { key: 'newspaper_hoarding', label: 'Newspaper / hoarding', group: 'offline', medium: 'offline' },
  { key: 'other', label: 'Other', group: 'unknown', medium: 'unknown' },
]

export function mediumForSource(source: string): SourceMedium {
  return SOURCE_OPTIONS.find((o) => o.key === source)?.medium ?? 'unknown'
}

/** Sources that only say "they messaged us"; the bot may still ask. */
const GENERIC_SOURCES = new Set(['whatsapp'])

export function isGenericSource(source: string | null | undefined): boolean {
  return !source || GENERIC_SOURCES.has(source)
}

export function sourceLabel(source: string | null | undefined): string {
  if (!source) return 'Unknown'
  const known = SOURCE_OPTIONS.find((o) => o.key === source)
  if (known) return known.label
  const tidy = source.replace(/[_-]+/g, ' ').trim()
  return tidy ? tidy.charAt(0).toUpperCase() + tidy.slice(1) : 'Unknown'
}

// ---- bot question ---------------------------------------------------

export const SOURCE_REPLY_PREFIX = 'SOURCE_'

type BotLanguage = 'en' | 'hi' | 'gu'

interface BotSourceRow {
  id: string
  key: string
  medium: 'organic_social' | 'organic_search' | 'referral' | 'offline' | 'direct' | 'unknown'
  title: Record<BotLanguage, string>
}

/** WhatsApp list rows: title max 24 characters. */
export const BOT_SOURCE_ROWS: BotSourceRow[] = [
  { id: 'SOURCE_INSTAGRAM', key: 'instagram', medium: 'organic_social', title: { en: 'Instagram', hi: 'Instagram', gu: 'Instagram' } },
  { id: 'SOURCE_FACEBOOK', key: 'facebook', medium: 'organic_social', title: { en: 'Facebook', hi: 'Facebook', gu: 'Facebook' } },
  { id: 'SOURCE_GOOGLE', key: 'google', medium: 'organic_search', title: { en: 'Google / Website', hi: 'Google / Website', gu: 'Google / Website' } },
  { id: 'SOURCE_WALK_IN', key: 'walk_in', medium: 'offline', title: { en: 'Visited our store', hi: 'स्टोर पर आया', gu: 'સ્ટોર પર આવ્યો' } },
  { id: 'SOURCE_REFERRAL', key: 'referral', medium: 'referral', title: { en: 'Friend / Family', hi: 'दोस्त / परिवार', gu: 'મિત્ર / પરિવાર' } },
  { id: 'SOURCE_NEWSPAPER', key: 'newspaper_hoarding', medium: 'offline', title: { en: 'Newspaper / Hoarding', hi: 'अख़बार / होर्डिंग', gu: 'અખબાર / હોર્ડિંગ' } },
  { id: 'SOURCE_OTHER', key: 'other', medium: 'unknown', title: { en: 'Other', hi: 'अन्य', gu: 'અન્ય' } },
]

export function isSourceReplyId(id: string | null | undefined): boolean {
  return Boolean(id && BOT_SOURCE_ROWS.some((r) => r.id === id))
}

export type BotSourceChoice = BotSourceRow

export function botSourceFromReplyId(id: string | null | undefined): BotSourceChoice | null {
  return BOT_SOURCE_ROWS.find((r) => r.id === id) ?? null
}

export function sourceQuestionCopy(language: BotLanguage) {
  switch (language) {
    case 'hi':
      return {
        body: 'आपने हमारे बारे में कैसे सुना? 😊',
        button: 'विकल्प चुनें',
        thanks: 'धन्यवाद! 🙏',
      }
    case 'gu':
      return {
        body: 'તમને અમારા વિશે કેવી રીતે ખબર પડી? 😊',
        button: 'વિકલ્પ પસંદ કરો',
        thanks: 'આભાર! 🙏',
      }
    default:
      return {
        body: 'How did you hear about us? 😊',
        button: 'Choose one',
        thanks: 'Thank you! 🙏',
      }
  }
}

// ---- reference codes in links / QR codes ------------------------------
//
// A link or QR code opens WhatsApp with a pre-filled first message that ends
// in "(ref:IG)". When that message arrives, the code tells us the source.

export interface RefLink {
  code: string
  source: string
  label: string
}

/** Built in; always active. Accounts can add their own in Settings. */
export const DEFAULT_REF_LINKS: RefLink[] = [
  { code: 'IG', source: 'instagram', label: 'Instagram' },
  { code: 'FB', source: 'facebook', label: 'Facebook' },
  { code: 'WEB', source: 'pradeep_jewellers_website', label: 'Website' },
  { code: 'GOOGLE', source: 'google', label: 'Google' },
  { code: 'STORE', source: 'walk_in', label: 'Store counter QR' },
  { code: 'NEWS', source: 'newspaper_hoarding', label: 'Newspaper / hoarding' },
]

export const REF_CODE_PATTERN = /^[A-Z0-9_-]{2,24}$/

export function normalizeRefCode(code: string): string {
  return code.trim().toUpperCase().replace(/\s+/g, '-')
}

/** Finds "(ref:IG)" / "ref: ig" / "ref-IG" in a message. Returns the code upper-cased. */
export function extractRefCode(text: string | null | undefined): string | null {
  if (!text) return null
  const m = text.match(/\bref\s*[:=-]\s*([a-z0-9_-]{2,24})/i)
  return m ? m[1].toUpperCase() : null
}

/** Looks a code up: the account's own links first, then the built-in ones. */
export function resolveRefCode(code: string, custom: RefLink[] = []): RefLink | null {
  const c = code.toUpperCase()
  return (
    custom.find((l) => l.code.toUpperCase() === c) ??
    DEFAULT_REF_LINKS.find((l) => l.code === c) ??
    null
  )
}

/** The text WhatsApp shows in the customer's message box. */
export function refLinkMessage(link: Pick<RefLink, 'code' | 'label'>): string {
  return `Hi! I found you through ${link.label} (ref:${link.code})`
}

/** wa.me link for a shop number (10 digits assumed India) and a reference code. */
export function refLinkUrl(shopNumber: string, link: Pick<RefLink, 'code' | 'label'>): string {
  const digits = shopNumber.replace(/\D/g, '')
  if (digits.length < 10) return ''
  const full = digits.length === 10 ? `91${digits}` : digits
  return `https://wa.me/${full}?text=${encodeURIComponent(refLinkMessage(link))}`
}
