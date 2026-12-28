import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Marketing consent (WhatsApp requirements doc #03).
 *
 * Meta only allows Marketing-category templates to customers who opted
 * in. A contact is eligible for a marketing send when
 * `contacts.marketing_opt_in` is true AND they have received fewer than
 * the account's `marketing_monthly_cap` marketing messages in the last
 * 30 days. Gold rate alerts and birthday wishes are logged but excluded from the cap.
 */

export const MARKETING_CAP_WINDOW_DAYS = 30
export const DEFAULT_MARKETING_MONTHLY_CAP = 4

export type ConsentTopic = 'marketing' | 'gold_alerts'
export type ConsentAction = 'opt_in' | 'opt_out'

export interface ConsentKeyword {
  /** 'all' = marketing + gold alerts. */
  topic: ConsentTopic | 'all'
  action: ConsentAction
}

function normalizeKeyword(text: string): string {
  return text
    .toLowerCase()
    .replace(/[.!?,'"“”‘’]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

// Exact-match only: "stop" inside a longer sentence ("don't stop the
// order") must not unsubscribe anyone.
const OPT_OUT_ALL = new Set([
  'stop',
  'unsubscribe',
  'stop all',
  'stop promotions',
  'stop offers',
  'stop messages',
  'बंद',
  'बंद करो',
  'बंद करें',
  'बंद करे',
  'બંધ',
  'બંધ કરો',
  'રોકો',
])

const OPT_OUT_GOLD = new Set([
  'stop alerts',
  'stop alert',
  'stop rate alerts',
  'stop gold alerts',
  'stop gold rate alerts',
])

const OPT_IN_MARKETING = new Set(['start', 'subscribe', 'start offers'])

/** Detect a consent keyword in an inbound text / quick-reply title. */
export function parseConsentKeyword(text: string | null | undefined): ConsentKeyword | null {
  if (!text) return null
  const key = normalizeKeyword(text)
  if (!key || key.length > 40) return null
  if (OPT_OUT_GOLD.has(key)) return { topic: 'gold_alerts', action: 'opt_out' }
  if (OPT_OUT_ALL.has(key)) return { topic: 'all', action: 'opt_out' }
  if (OPT_IN_MARKETING.has(key)) return { topic: 'marketing', action: 'opt_in' }
  return null
}

/** True for a template category that requires marketing consent. */
export function isMarketingCategory(category: string | null | undefined): boolean {
  return (category ?? '').trim().toLowerCase() === 'marketing'
}

export type IneligibleReason = 'not_opted_in' | 'frequency_cap'

export interface Eligibility {
  eligible: boolean
  reason?: IneligibleReason
}

export function evaluateMarketingEligibility(args: {
  optedIn: boolean
  sendsInWindow: number
  cap: number
}): Eligibility {
  if (!args.optedIn) return { eligible: false, reason: 'not_opted_in' }
  if (args.sendsInWindow >= args.cap) return { eligible: false, reason: 'frequency_cap' }
  return { eligible: true }
}

export function ineligibleReasonLabel(reason: IneligibleReason): string {
  return reason === 'not_opted_in'
    ? 'Skipped: not opted in to marketing'
    : 'Skipped: monthly marketing limit reached'
}

export function capWindowStart(now: number = Date.now()): string {
  return new Date(now - MARKETING_CAP_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString()
}

const IN_CHUNK = 200

function chunk<T>(items: T[], size = IN_CHUNK): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

export async function getMarketingMonthlyCap(
  db: SupabaseClient,
  accountId: string,
): Promise<number> {
  const { data } = await db
    .from('accounts')
    .select('marketing_monthly_cap')
    .eq('id', accountId)
    .maybeSingle()
  const cap = (data as { marketing_monthly_cap?: number } | null)?.marketing_monthly_cap
  return typeof cap === 'number' ? cap : DEFAULT_MARKETING_MONTHLY_CAP
}

/**
 * Eligibility for each contact id. Contacts missing from the result
 * were not found in the account (treat as ineligible).
 */
export async function getMarketingEligibility(
  db: SupabaseClient,
  accountId: string,
  contactIds: string[],
  cap?: number,
): Promise<Map<string, Eligibility>> {
  const result = new Map<string, Eligibility>()
  const ids = [...new Set(contactIds)]
  if (ids.length === 0) return result

  const effectiveCap = cap ?? (await getMarketingMonthlyCap(db, accountId))
  const since = capWindowStart()

  const optedIn = new Map<string, boolean>()
  const sends = new Map<string, number>()

  for (const part of chunk(ids)) {
    const { data: contacts, error } = await db
      .from('contacts')
      .select('id, marketing_opt_in')
      .eq('account_id', accountId)
      .in('id', part)
    if (error) throw new Error(`Failed to load consent: ${error.message}`)
    for (const c of contacts ?? []) {
      optedIn.set(c.id as string, Boolean(c.marketing_opt_in))
    }

    const { data: logRows, error: logErr } = await db
      .from('marketing_message_log')
      .select('contact_id')
      .eq('account_id', accountId)
      .eq('kind', 'broadcast')
      .gte('sent_at', since)
      .in('contact_id', part)
    if (logErr) throw new Error(`Failed to load marketing log: ${logErr.message}`)
    for (const row of logRows ?? []) {
      const id = row.contact_id as string
      sends.set(id, (sends.get(id) ?? 0) + 1)
    }
  }

  for (const [id, isOptedIn] of optedIn) {
    result.set(
      id,
      evaluateMarketingEligibility({
        optedIn: isOptedIn,
        sendsInWindow: sends.get(id) ?? 0,
        cap: effectiveCap,
      }),
    )
  }
  return result
}

/** Record one consent change on the contact and in the audit log. */
export async function setMarketingConsent(
  db: SupabaseClient,
  args: {
    accountId: string
    contactId: string
    optIn: boolean
    source: string
    detail?: string | null
    actorUserId?: string | null
  },
): Promise<void> {
  const now = new Date().toISOString()
  const update = args.optIn
    ? {
        marketing_opt_in: true,
        marketing_opt_in_at: now,
        marketing_opt_in_source: args.source,
        marketing_prompted_at: now,
      }
    : { marketing_opt_in: false, marketing_opt_out_at: now, marketing_prompted_at: now }

  const { error } = await db
    .from('contacts')
    .update(update)
    .eq('id', args.contactId)
    .eq('account_id', args.accountId)
  if (error) throw new Error(`Failed to update marketing consent: ${error.message}`)

  await logConsentEvent(db, {
    accountId: args.accountId,
    contactId: args.contactId,
    topic: 'marketing',
    action: args.optIn ? 'opt_in' : 'opt_out',
    source: args.source,
    detail: args.detail,
    actorUserId: args.actorUserId,
  })
}

export async function logConsentEvent(
  db: SupabaseClient,
  args: {
    accountId: string
    contactId: string
    topic: ConsentTopic
    action: ConsentAction
    source: string
    detail?: string | null
    actorUserId?: string | null
  },
): Promise<void> {
  const { error } = await db.from('contact_consent_events').insert({
    account_id: args.accountId,
    contact_id: args.contactId,
    topic: args.topic,
    action: args.action,
    source: args.source,
    detail: args.detail ?? null,
    actor_user_id: args.actorUserId ?? null,
  })
  if (error) {
    // The contact row already carries the new state; a missing audit
    // row should not fail the customer-facing action.
    console.error('[consent] failed to log consent event:', error.message)
  }
}

export async function logMarketingSends(
  db: SupabaseClient,
  rows: Array<{
    accountId: string
    contactId: string
    kind: 'broadcast' | 'gold_alert' | 'birthday'
    templateName?: string | null
    whatsappMessageId?: string | null
  }>,
): Promise<void> {
  if (rows.length === 0) return
  const { error } = await db.from('marketing_message_log').insert(
    rows.map((r) => ({
      account_id: r.accountId,
      contact_id: r.contactId,
      kind: r.kind,
      template_name: r.templateName ?? null,
      whatsapp_message_id: r.whatsappMessageId ?? null,
    })),
  )
  if (error) console.error('[consent] failed to log marketing sends:', error.message)
}
