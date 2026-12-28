import type { ParsedCustomerAcquisition } from '@/lib/whatsapp/customer-acquisition'

/**
 * Recognise the pre-filled WhatsApp messages the Pradeep Jewellers app sends
 * when a customer taps "Enquire" on a product or on a savings scheme.
 *
 * We match on a few phrases that rarely change, not on the whole text, and
 * need at least two of them, so small edits (new line, price format, store
 * name) do not break recognition. If the app team rewrites these phrases,
 * change them here, in one place.
 */
export const APP_PRODUCT_MARKERS = [
  "i'm interested in this piece",
  'my details:',
  'share availability and next steps',
]

export const APP_SCHEME_MARKERS = [
  'enroll in your savings scheme',
  'my details:',
  'share enrollment steps',
]

export const APP_SOURCE = 'pradeep_jewellers_app'

export type AppEnquiryKind = 'product' | 'scheme'

export interface AppEnquiry {
  kind: AppEnquiryKind
  /** Product line, for example "Arya Pear Diamond Twist Bracelet - 14K Yellow Gold". */
  product?: string
  sku?: string
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

function hits(normalized: string, markers: string[]): number {
  return markers.filter((m) => normalized.includes(m)).length
}

export function detectAppEnquiry(text: string | null | undefined): AppEnquiry | null {
  const raw = text?.trim()
  if (!raw) return null
  const n = normalize(raw)

  if (hits(n, APP_PRODUCT_MARKERS) >= 2) {
    const product = raw.match(/^\s*Product:\s*(.+)$/im)?.[1]?.trim()
    const sku = raw.match(/^\s*SKU:\s*(.+)$/im)?.[1]?.trim()
    return { kind: 'product', product: product || undefined, sku: sku || undefined }
  }
  if (hits(n, APP_SCHEME_MARKERS) >= 2) {
    return { kind: 'scheme' }
  }
  return null
}

export function appEnquiryAcquisition(enquiry: AppEnquiry): ParsedCustomerAcquisition {
  if (enquiry.kind === 'scheme') {
    return {
      source: APP_SOURCE,
      medium: 'direct',
      source_detail: 'scheme_enquiry',
      tracking_code: 'PJ_APP_SCHEME',
    }
  }
  const content = [enquiry.sku, enquiry.product].filter(Boolean).join(' - ')
  return {
    source: APP_SOURCE,
    medium: 'direct',
    source_detail: 'product_enquiry',
    tracking_code: 'PJ_APP_PRODUCT',
    content: content ? content.slice(0, 255) : undefined,
  }
}
