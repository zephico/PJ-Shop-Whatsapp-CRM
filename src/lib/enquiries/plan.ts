import { detectAppEnquiry } from '@/lib/whatsapp/app-enquiry'

/**
 * Product-enquiry rules that need no database: recognising an enquiry,
 * what the bot and the push say, and how the Catalogue ranks products by
 * enquiries. Pure functions, easy to test.
 */

export type EnquiryLanguage = 'en' | 'hi' | 'gu'
export type EnquirySource = 'app_message' | 'typed_sku' | 'typed_name'

export interface ProductEnquiryHit {
  source: EnquirySource
  sku?: string
  /** Product name as the customer's message gives it. */
  name?: string
}

/** "PJ-RING-0002": the storefront's SKU format. */
const SKU_RE = /\bPJ-[A-Z0-9]{2,8}-\d{2,6}\b/i

/**
 * Is this message a customer asking about one particular product?
 *  - the Pradeep Jewellers app's pre-filled "Enquire" message, or
 *  - a message that contains a SKU.
 */
export function detectProductEnquiry(text: string | null | undefined): ProductEnquiryHit | null {
  const raw = text?.trim()
  if (!raw) return null

  const app = detectAppEnquiry(raw)
  if (app?.kind === 'product') {
    return { source: 'app_message', sku: app.sku?.toUpperCase().trim() || undefined, name: app.product }
  }
  if (app) return null // a savings-scheme enquiry is not a product enquiry

  const sku = SKU_RE.exec(raw)?.[0]
  return sku ? { source: 'typed_sku', sku: sku.toUpperCase() } : null
}

export function enquiryReplyText(language: EnquiryLanguage): string {
  switch (language) {
    case 'hi':
      return 'आपकी रुचि के लिए धन्यवाद! 🙏\n\nहमारे executive जल्द ही आपसे संपर्क करेंगे.'
    case 'gu':
      return 'તમારા રસ બદલ આભાર! 🙏\n\nઅમારા executive ટૂંક સમયમાં તમારો સંપર્ક કરશે.'
    default:
      return 'Thank you for your interest! 🙏\n\nOur executive will reach out to you shortly.'
  }
}

export interface EnquiryPush {
  title: string
  body: string
  url: string
  tag: string
}

/** The push the assigned person gets. */
export function buildEnquiryPush(args: {
  enquiryId: string
  conversationId: string
  productName: string | null | undefined
  sku: string | null | undefined
  contactName: string | null | undefined
  contactPhone: string | null | undefined
}): EnquiryPush {
  const product = args.productName?.trim() || args.sku?.trim() || 'a product'
  const who = args.contactName?.trim() || (args.contactPhone ? `+${args.contactPhone.replace(/\D/g, '')}` : 'a customer')
  const sku = args.sku && args.productName ? ` (${args.sku})` : ''
  return {
    title: `New enquiry: ${product}`,
    body: `${who} asked about ${product}${sku}`,
    url: `/inbox?c=${encodeURIComponent(args.conversationId)}`,
    tag: `enquiry-${args.enquiryId}`,
  }
}

// ---- ranking for the Catalogue ---------------------------------

export interface EnquiryStat {
  storefront_product_id: string
  total: number
  last_at: string
  week: number
  month: number
  open: number
}

export type EnquiryFilter = 'any' | 'enquired' | 'never' | 'open' | 'week' | 'month'
export type CatalogueSort = 'newest' | 'name' | 'weight_asc' | 'weight_desc' | 'most' | 'least' | 'recent'

export const ENQUIRY_FILTERS: EnquiryFilter[] = ['any', 'enquired', 'never', 'open', 'week', 'month']
export const CATALOGUE_SORTS: CatalogueSort[] = ['newest', 'name', 'weight_asc', 'weight_desc', 'most', 'least', 'recent']

const RANK_SORTS: CatalogueSort[] = ['most', 'least', 'recent']

/** True when the page must start from our enquiry data, not the storefront's own order. */
export function isRankedMode(sort: CatalogueSort, filter: EnquiryFilter): boolean {
  if (filter === 'never') return false
  return RANK_SORTS.includes(sort) || filter !== 'any'
}

/** Product ids in the order the Catalogue should show them. */
export function rankedIds(stats: EnquiryStat[], filter: EnquiryFilter, sort: CatalogueSort): string[] {
  const keep = (s: EnquiryStat) => {
    switch (filter) {
      case 'open': return s.open > 0
      case 'week': return s.week > 0
      case 'month': return s.month > 0
      default: return s.total > 0
    }
  }
  const lastAt = (s: EnquiryStat) => Date.parse(s.last_at) || 0
  const compare = (a: EnquiryStat, b: EnquiryStat) => {
    switch (sort) {
      case 'most': return b.total - a.total || lastAt(b) - lastAt(a)
      case 'least': return a.total - b.total || lastAt(a) - lastAt(b)
      default: return lastAt(b) - lastAt(a)
    }
  }
  return stats.filter(keep).sort(compare).map((s) => s.storefront_product_id)
}

export function parseSort(value: string | null): CatalogueSort {
  return CATALOGUE_SORTS.includes(value as CatalogueSort) ? (value as CatalogueSort) : 'newest'
}

export function parseEnquiryFilter(value: string | null): EnquiryFilter {
  return ENQUIRY_FILTERS.includes(value as EnquiryFilter) ? (value as EnquiryFilter) : 'any'
}


// ---- a product named in plain words ------------------------------------

/** Words that show the customer wants to know about / buy something. */
const INTEREST_WORDS = [
  'interested', 'interest', 'price', 'cost', 'available', 'availability', 'want', 'need', 'looking', 'buy',
  'details', 'chahiye', 'chahie', 'kitne', 'kitna', 'kimat', 'dikhao', 'show',
]
const INTEREST_PHRASES = ['how much', 'do you have', 'is there']

/** Everything that is not the product itself. */
const FILLER_WORDS = new Set([
  ...INTEREST_WORDS, 'hi', 'hello', 'hey', 'hii', 'i', 'im', 'am', 'is', 'are', 'a', 'an', 'the', 'for', 'in', 'of',
  'this', 'that', 'to', 'about', 'you', 'your', 'do', 'have', 'please', 'pls', 'plz', 'how', 'much', 'what', 'me',
  'kindly', 'sir', 'madam', 'can', 'could', 'would', 'like', 'any', 'some', 'one', 'my', 'send', 'tell', 'share',
  'pic', 'pics', 'photo', 'photos', 'image', 'with', 'and', 'regarding', 'on', 'at', 'it', 'there', 'here', 'ok',
  'thanks', 'thank', 'hai', 'hain', 'ka', 'ke', 'ki', 'bhej', 'ye', 'yeh', 'mujhe', 'muje', 'aap', 'ap', 'se', 'ko',
])

const words = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean)

/**
 * "Hi Im interested for Ladies solitaire ring" -> ["ladies", "solitaire", "ring"].
 * Returns null unless the message shows interest AND leaves some words that
 * could be a product. The caller still has to find that product in the
 * storefront before treating it as an enquiry.
 */
export function extractProductWords(text: string | null | undefined): string[] | null {
  const raw = text?.trim()
  if (!raw || raw.length > 200) return null
  const lower = raw.toLowerCase()
  const all = words(raw)
  const interested = all.some((w) => INTEREST_WORDS.includes(w)) || INTEREST_PHRASES.some((p) => lower.includes(p))
  if (!interested) return null
  const rest = all
    .filter((w) => !FILLER_WORDS.has(w) && w.length > 1 && !/^\d+$/.test(w))
    // rings -> ring, earrings -> earring: product names are singular
    .map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('ies') ? w.slice(0, -1) : w))
  return rest.length > 0 && rest.length <= 8 ? rest : null
}

/**
 * Decide from the storefront's matches for those words:
 * one match = that product; several = a general enquiry (no product);
 * none, or one vague word with many matches = not an enquiry at all.
 */
export function resolveNameMatches<T>(
  tokens: string[],
  matches: T[],
): { enquiry: boolean; product: T | null } {
  if (matches.length === 0) return { enquiry: false, product: null }
  if (matches.length === 1) return { enquiry: true, product: matches[0] }
  return tokens.length >= 2 ? { enquiry: true, product: null } : { enquiry: false, product: null }
}
