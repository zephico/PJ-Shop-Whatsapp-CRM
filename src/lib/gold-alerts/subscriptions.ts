import type { SupabaseClient } from '@supabase/supabase-js'
import { logConsentEvent, setMarketingConsent } from '@/lib/marketing/consent'
import type { GoldAlertFrequency } from './plan'

/**
 * Subscribe (or change frequency). Subscribing is an explicit opt-in,
 * so it also records marketing consent (decided 2026-12-11).
 * `baseline22k` is the rate a big move is measured from.
 */
export async function subscribeToGoldAlerts(
  db: SupabaseClient,
  args: {
    accountId: string
    contactId: string
    frequency: GoldAlertFrequency
    source: string
    baseline22k: number | null
    actorUserId?: string | null
  },
): Promise<void> {
  const now = new Date().toISOString()
  const { error } = await db.from('gold_rate_subscriptions').upsert(
    {
      account_id: args.accountId,
      contact_id: args.contactId,
      frequency: args.frequency,
      active: true,
      source: args.source,
      subscribed_at: now,
      unsubscribed_at: null,
      last_alert_rate_22k: args.baseline22k,
      updated_at: now,
    },
    { onConflict: 'contact_id' },
  )
  if (error) throw new Error(`Failed to save gold alert subscription: ${error.message}`)

  await logConsentEvent(db, {
    accountId: args.accountId,
    contactId: args.contactId,
    topic: 'gold_alerts',
    action: 'opt_in',
    source: args.source,
    detail: args.frequency,
    actorUserId: args.actorUserId,
  })

  const { data: contact } = await db
    .from('contacts')
    .select('marketing_opt_in')
    .eq('id', args.contactId)
    .eq('account_id', args.accountId)
    .maybeSingle()
  if (!contact?.marketing_opt_in) {
    await setMarketingConsent(db, {
      accountId: args.accountId,
      contactId: args.contactId,
      optIn: true,
      source: 'gold_alert_signup',
      actorUserId: args.actorUserId,
    })
  }
}

/** Returns true when an active subscription was switched off. */
export async function unsubscribeFromGoldAlerts(
  db: SupabaseClient,
  args: {
    accountId: string
    contactId: string
    source: string
    actorUserId?: string | null
  },
): Promise<boolean> {
  const now = new Date().toISOString()
  const { data, error } = await db
    .from('gold_rate_subscriptions')
    .update({ active: false, unsubscribed_at: now, updated_at: now })
    .eq('account_id', args.accountId)
    .eq('contact_id', args.contactId)
    .eq('active', true)
    .select('id')
  if (error) throw new Error(`Failed to stop gold alerts: ${error.message}`)
  const changed = (data ?? []).length > 0
  if (changed) {
    await logConsentEvent(db, {
      accountId: args.accountId,
      contactId: args.contactId,
      topic: 'gold_alerts',
      action: 'opt_out',
      source: args.source,
      actorUserId: args.actorUserId,
    })
  }
  return changed
}

export async function getActiveGoldSubscription(
  db: SupabaseClient,
  accountId: string,
  contactId: string,
): Promise<{ frequency: GoldAlertFrequency } | null> {
  const { data } = await db
    .from('gold_rate_subscriptions')
    .select('frequency')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .eq('active', true)
    .maybeSingle()
  return (data as { frequency: GoldAlertFrequency } | null) ?? null
}
