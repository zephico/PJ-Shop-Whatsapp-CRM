import type { SupabaseClient } from '@supabase/supabase-js'
import type { Contact } from '@/types'

/**
 * Customer segments for broadcasts (requirements doc #05). Evaluated in
 * SQL by filter_contacts_by_segment (migration 038). Every key is
 * optional; an empty object matches every contact.
 */
export interface SegmentFilters {
  opted_in_only?: boolean
  min_total_spent?: number
  max_total_spent?: number
  has_purchased?: boolean
  /** Bought before, but not in the last N months. */
  lapsed_months?: number
  purchased_within_months?: number
  birthday_this_month?: boolean
  anniversary_this_month?: boolean
  loyalty_tier?: string
  city?: string
  preferred_metal?: string
  /** Bought in any of these comma-separated categories (matches category or items). */
  purchase_category?: string
  gold_alert_subscribers?: boolean
}

const NUMBER_KEYS = [
  'min_total_spent',
  'max_total_spent',
  'lapsed_months',
  'purchased_within_months',
] as const
const BOOLEAN_KEYS = [
  'opted_in_only',
  'has_purchased',
  'birthday_this_month',
  'anniversary_this_month',
  'gold_alert_subscribers',
] as const
const TEXT_KEYS = ['loyalty_tier', 'city', 'preferred_metal', 'purchase_category'] as const

/** Drop empty / invalid values so the SQL sees only real constraints. */
export function cleanSegmentFilters(input: SegmentFilters): SegmentFilters {
  const out: SegmentFilters = {}
  for (const key of NUMBER_KEYS) {
    const v = input[key]
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
      out[key] = key.endsWith('_months') ? Math.round(v) : v
    }
  }
  for (const key of BOOLEAN_KEYS) {
    if (input[key] === true) out[key] = true
  }
  for (const key of TEXT_KEYS) {
    const v = input[key]?.trim()
    if (v) out[key] = v
  }
  return out
}

export function isEmptySegment(filters: SegmentFilters): boolean {
  return Object.keys(cleanSegmentFilters(filters)).length === 0
}

function inr(n: number): string {
  return `₹${n.toLocaleString('en-IN')}`
}

/** Human-readable summary, e.g. "spent ≥ ₹1,00,000 · birthday this month". */
export function describeSegment(input: SegmentFilters): string {
  const f = cleanSegmentFilters(input)
  const parts: string[] = []
  if (f.opted_in_only) parts.push('opted in')
  if (f.has_purchased) parts.push('has purchased')
  if (f.min_total_spent != null) parts.push(`spent ≥ ${inr(f.min_total_spent)}`)
  if (f.max_total_spent != null) parts.push(`spent ≤ ${inr(f.max_total_spent)}`)
  if (f.lapsed_months != null) parts.push(`no purchase in ${f.lapsed_months} months`)
  if (f.purchased_within_months != null) parts.push(`bought in last ${f.purchased_within_months} months`)
  if (f.birthday_this_month) parts.push('birthday this month')
  if (f.anniversary_this_month) parts.push('anniversary this month')
  if (f.loyalty_tier) parts.push(`tier ${f.loyalty_tier}`)
  if (f.city) parts.push(`city ${f.city}`)
  if (f.preferred_metal) parts.push(`prefers ${f.preferred_metal}`)
  if (f.purchase_category) parts.push(`bought ${f.purchase_category}`)
  if (f.gold_alert_subscribers) parts.push('gold alert subscribers')
  return parts.length > 0 ? parts.join(' · ') : 'all contacts'
}

const PAGE = 1000

/** All contacts in the segment (pages past PostgREST's 1000-row cap). */
export async function fetchSegmentContacts(
  db: SupabaseClient,
  filters: SegmentFilters,
): Promise<Contact[]> {
  const p_filters = cleanSegmentFilters(filters)
  const all: Contact[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .rpc('filter_contacts_by_segment', { p_filters })
      .range(from, from + PAGE - 1)
    if (error) throw new Error(`Segment filter failed: ${error.message}`)
    const rows = (data ?? []) as Contact[]
    all.push(...rows)
    if (rows.length < PAGE) break
  }
  return all
}

export async function countSegmentContacts(
  db: SupabaseClient,
  filters: SegmentFilters,
): Promise<number> {
  // POST with count + a 1-row page (a HEAD request would send the JSON
  // filter as a query-string argument).
  const { count, error } = await db
    .rpc('filter_contacts_by_segment', { p_filters: cleanSegmentFilters(filters) }, { count: 'exact' })
    .select('id')
    .limit(1)
  if (error) throw new Error(`Segment count failed: ${error.message}`)
  return count ?? 0
}
