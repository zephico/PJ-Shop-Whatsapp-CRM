import { describe, expect, it } from 'vitest'
import {
  buildEnquiryPush,
  detectProductEnquiry,
  enquiryReplyText,
  extractProductWords,
  resolveNameMatches,
  isRankedMode,
  rankedIds,
  type EnquiryStat,
} from './plan'

const APP_MSG =
  "Hi, I'm interested in this piece.\n\nProduct: Tiger Ring\nSKU: pj-ring-0002\n\nMy details:\nName: Asha\n\nPlease share availability and next steps."

describe('detectProductEnquiry', () => {
  it('reads the product and SKU from the app message', () => {
    expect(detectProductEnquiry(APP_MSG)).toEqual({ source: 'app_message', sku: 'PJ-RING-0002', name: 'Tiger Ring' })
  })
  it('still counts an app message that names no product', () => {
    const msg = "I'm interested in this piece. My details: Asha. Please share availability and next steps."
    expect(detectProductEnquiry(msg)).toEqual({ source: 'app_message', sku: undefined, name: undefined })
  })
  it('finds a typed SKU', () => {
    expect(detectProductEnquiry('do you have pj-mang-1596 in stock?')).toEqual({ source: 'typed_sku', sku: 'PJ-MANG-1596' })
  })
  it('ignores scheme enquiries, rate questions and plain chat', () => {
    expect(detectProductEnquiry("I'd like to enroll in your savings scheme. My details: Asha. Please share enrollment steps.")).toBeNull()
    expect(detectProductEnquiry('gold rate today?')).toBeNull()
    expect(detectProductEnquiry('hello')).toBeNull()
    expect(detectProductEnquiry(null)).toBeNull()
  })
})

describe('enquiryReplyText', () => {
  it('thanks the customer without naming the product, in each language', () => {
    expect(enquiryReplyText('en')).toBe('Thank you for your interest! 🙏\n\nOur executive will reach out to you shortly.')
    expect(enquiryReplyText('hi')).toContain('धन्यवाद')
    expect(enquiryReplyText('gu')).toContain('આભાર')
  })
})

describe('buildEnquiryPush', () => {
  it('says who asked about what and opens the chat', () => {
    expect(
      buildEnquiryPush({ enquiryId: 'e1', conversationId: 'c 1', productName: 'Tiger Ring', sku: 'PJ-RING-0002', contactName: 'Asha', contactPhone: '9199' }),
    ).toEqual({ title: 'New enquiry: Tiger Ring', body: 'Asha asked about Tiger Ring (PJ-RING-0002)', url: '/inbox?c=c%201', tag: 'enquiry-e1' })
  })
  it('falls back to the SKU and the phone number', () => {
    const p = buildEnquiryPush({ enquiryId: 'e2', conversationId: 'c', productName: null, sku: 'PJ-X-1', contactName: null, contactPhone: '+91 99000 00001' })
    expect(p.title).toBe('New enquiry: PJ-X-1')
    expect(p.body).toBe('+919900000001 asked about PJ-X-1')
  })
})

const stat = (id: string, total: number, last: string, extra: Partial<EnquiryStat> = {}): EnquiryStat => ({
  storefront_product_id: id, total, last_at: last, week: 0, month: 0, open: 0, ...extra,
})
const STATS = [
  stat('a', 5, '2026-12-01T00:00:00Z', { month: 1 }),
  stat('b', 2, '2026-12-27T00:00:00Z', { week: 2, month: 2, open: 1 }),
  stat('c', 5, '2026-12-20T00:00:00Z', { month: 3 }),
  stat('d', 1, '2026-12-28T00:00:00Z', { week: 1, month: 1, open: 1 }),
]

describe('rankedIds', () => {
  it('most enquired: highest count first, ties by most recent', () => {
    expect(rankedIds(STATS, 'enquired', 'most')).toEqual(['c', 'a', 'b', 'd'])
  })
  it('least enquired: lowest count first, ties by the longest-quiet', () => {
    expect(rankedIds(STATS, 'enquired', 'least')).toEqual(['d', 'b', 'a', 'c'])
  })
  it('recently enquired: latest first', () => {
    expect(rankedIds(STATS, 'enquired', 'recent')).toEqual(['d', 'b', 'c', 'a'])
  })
  it('open / week / month filters keep only matching products', () => {
    expect(rankedIds(STATS, 'open', 'recent')).toEqual(['d', 'b'])
    expect(rankedIds(STATS, 'week', 'most')).toEqual(['b', 'd'])
    expect(rankedIds(STATS, 'month', 'most')).toEqual(['c', 'a', 'b', 'd'])
  })
})

describe('isRankedMode', () => {
  it('uses enquiry data for enquiry sorts and filters, not for plain browsing or "never"', () => {
    expect(isRankedMode('newest', 'any')).toBe(false)
    expect(isRankedMode('name', 'any')).toBe(false)
    expect(isRankedMode('most', 'any')).toBe(true)
    expect(isRankedMode('newest', 'open')).toBe(true)
    expect(isRankedMode('most', 'never')).toBe(false)
    expect(isRankedMode('newest', 'never')).toBe(false)
  })
})

describe('product named in plain words', () => {
  it('pulls the product words out of an interested message', () => {
    expect(extractProductWords('Hi Im interested for Ladies solitaire ring')).toEqual(['ladies', 'solitaire', 'ring'])
    expect(extractProductWords('price of tiger ring please')).toEqual(['tiger', 'ring'])
    expect(extractProductWords('want stud earrings')).toEqual(['stud', 'earring'])
    expect(extractProductWords('Do you have eternity band available?')).toEqual(['eternity', 'band'])
  })
  it('ignores messages that show no interest or name nothing', () => {
    expect(extractProductWords('Good morning')).toBeNull()
    expect(extractProductWords('I am interested')).toBeNull()
    expect(extractProductWords('ring')).toBeNull()
    expect(extractProductWords('')).toBeNull()
  })
  it('one match is that product, several is general, none is not an enquiry', () => {
    expect(resolveNameMatches(['a', 'b'], ['x'])).toEqual({ enquiry: true, product: 'x' })
    expect(resolveNameMatches(['a', 'b'], ['x', 'y'])).toEqual({ enquiry: true, product: null })
    expect(resolveNameMatches(['ring'], ['x', 'y'])).toEqual({ enquiry: false, product: null })
    expect(resolveNameMatches(['a', 'b'], [])).toEqual({ enquiry: false, product: null })
  })
})
