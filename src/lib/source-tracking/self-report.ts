import { supabaseAdmin } from '@/lib/supabase/admin'
import { setContactSourceIfUnset } from '@/lib/whatsapp/customer-acquisition'
import { isGenericSource, type BotSourceChoice } from '@/lib/source-tracking/sources'

/** The bot asked "How did you hear about us?"; remember that it asked, so it never asks twice. */
export async function markSourcePrompted(contactId: string, accountId: string): Promise<void> {
  const { error } = await supabaseAdmin()
    .from('contacts')
    .update({ source_prompted_at: new Date().toISOString() })
    .eq('id', contactId)
    .eq('account_id', accountId)
  if (error) throw new Error(`Failed to mark source prompted: ${error.message}`)
}

/**
 * The customer picked an answer. Saves it on the contact (never overriding a
 * specific source we already know) and, when the first touch was only the
 * generic "they messaged us", records the answer on that touch too.
 */
export async function recordSelfReportedSource(args: {
  contactId: string
  accountId: string
  choice: BotSourceChoice
}): Promise<void> {
  const supabase = supabaseAdmin()
  await setContactSourceIfUnset(supabase, args.accountId, args.contactId, args.choice.key)

  const { data: touch } = await supabase
    .from('customer_acquisition')
    .select('id, source')
    .eq('customer_id', args.contactId)
    .eq('is_first_touch', true)
    .maybeSingle()
  const row = touch as { id: string; source: string } | null
  if (row && isGenericSource(row.source)) {
    await supabase
      .from('customer_acquisition')
      .update({
        source: args.choice.key,
        medium: args.choice.medium,
        source_detail: 'self_reported_in_bot',
        updated_at: new Date().toISOString(),
      })
      .eq('id', row.id)
  }
}
