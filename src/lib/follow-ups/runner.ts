import { supabaseAdmin } from '@/lib/supabase/admin'
import { sendPush } from '@/lib/push/send'
import { autoDueAt, buildFollowUpPayload } from './plan'

/** Tag the automatic rule looks for (managed by the audience-tags job). */
export const INTERESTED_TAG_NAME = 'Interested but not purchased'

const MAX_REMINDERS_PER_RUN = 200
const MAX_AUTO_PER_ACCOUNT = 200

export interface FollowUpRunResult {
  created: number
  reminded: number
  error?: string
}

/**
 * Called every few minutes by the cron job:
 *   1. Accounts that switched the rule on get a follow-up for every
 *      customer tagged "Interested but not purchased" (once per customer).
 *   2. Every open follow-up that has fallen due gets one push to its
 *      owner (or to the whole team when nobody owns it yet).
 */
export async function runFollowUps(now: number = Date.now()): Promise<FollowUpRunResult> {
  const result: FollowUpRunResult = { created: 0, reminded: 0 }
  try {
    result.created = await createAutomaticFollowUps(now)
    result.reminded = await sendDueReminders(now)
  } catch (err) {
    result.error = err instanceof Error ? err.message : String(err)
    console.error('[follow-ups] run failed:', result.error)
  }
  return result
}

async function createAutomaticFollowUps(now: number): Promise<number> {
  const db = supabaseAdmin()
  const { data: settings, error } = await db
    .from('follow_up_settings')
    .select('account_id, auto_due_hours')
    .eq('auto_interested_enabled', true)
  if (error) throw new Error(`settings: ${error.message}`)

  let created = 0
  for (const s of (settings ?? []) as { account_id: string; auto_due_hours: number }[]) {
    const { data: tags } = await db
      .from('tags')
      .select('id')
      .eq('account_id', s.account_id)
      .ilike('name', INTERESTED_TAG_NAME)
    const tagIds = ((tags ?? []) as { id: string }[]).map((t) => t.id)
    if (tagIds.length === 0) continue

    const { data: tagged } = await db.from('contact_tags').select('contact_id').in('tag_id', tagIds).limit(2000)
    const contactIds = [...new Set(((tagged ?? []) as { contact_id: string }[]).map((r) => r.contact_id))]
    if (contactIds.length === 0) continue

    // Customers that already had an automatic follow-up (any status) are skipped.
    const { data: already } = await db
      .from('follow_ups')
      .select('contact_id')
      .eq('source', 'auto_interested')
      .in('contact_id', contactIds)
    const skip = new Set(((already ?? []) as { contact_id: string }[]).map((r) => r.contact_id))
    const todo = contactIds.filter((id) => !skip.has(id)).slice(0, MAX_AUTO_PER_ACCOUNT)
    if (todo.length === 0) continue

    // Contacts must belong to this account (tags are account-scoped, but be sure).
    const { data: contacts } = await db.from('contacts').select('id').eq('account_id', s.account_id).in('id', todo)
    const valid = ((contacts ?? []) as { id: string }[]).map((c) => c.id)
    if (valid.length === 0) continue

    // Owner = whoever the customer's latest chat is assigned to.
    const { data: convs } = await db
      .from('conversations')
      .select('id, contact_id, assigned_agent_id, last_message_at')
      .in('contact_id', valid)
      .order('last_message_at', { ascending: false, nullsFirst: false })
    const latest = new Map<string, { id: string; assigned: string | null }>()
    for (const c of (convs ?? []) as { id: string; contact_id: string; assigned_agent_id: string | null }[]) {
      if (!latest.has(c.contact_id)) latest.set(c.contact_id, { id: c.id, assigned: c.assigned_agent_id })
    }

    const dueAt = autoDueAt(s.auto_due_hours, now)
    for (const contactId of valid) {
      const conv = latest.get(contactId)
      const { error: insertError } = await db.from('follow_ups').insert({
        account_id: s.account_id,
        contact_id: contactId,
        conversation_id: conv?.id ?? null,
        assigned_to: conv?.assigned ?? null,
        note: 'Interested but not purchased yet. Follow up until they buy or close the enquiry.',
        due_at: dueAt,
        source: 'auto_interested',
      })
      if (!insertError) created++
      // 23505 = a parallel run already created it. Anything else is logged.
      else if (insertError.code !== '23505') console.error('[follow-ups] auto create failed:', insertError.message)
    }
  }
  return created
}

async function sendDueReminders(now: number): Promise<number> {
  const db = supabaseAdmin()
  const { data, error } = await db
    .from('follow_ups')
    .select('id, account_id, contact_id, assigned_to, note')
    .eq('status', 'open')
    .is('reminded_at', null)
    .lte('due_at', new Date(now).toISOString())
    .order('due_at', { ascending: true })
    .limit(MAX_REMINDERS_PER_RUN)
  if (error) throw new Error(`due list: ${error.message}`)
  const due = (data ?? []) as {
    id: string
    account_id: string
    contact_id: string
    assigned_to: string | null
    note: string | null
  }[]
  if (due.length === 0) return 0

  const { data: contacts } = await db
    .from('contacts')
    .select('id, name, phone')
    .in('id', [...new Set(due.map((d) => d.contact_id))])
  const byId = new Map(((contacts ?? []) as { id: string; name: string | null; phone: string | null }[]).map((c) => [c.id, c]))

  let reminded = 0
  for (const f of due) {
    // Claim it first, so an overlapping run cannot send the same reminder twice.
    const { data: claimed } = await db
      .from('follow_ups')
      .update({ reminded_at: new Date(now).toISOString() })
      .eq('id', f.id)
      .is('reminded_at', null)
      .select('id')
    if (!claimed || claimed.length === 0) continue

    const c = byId.get(f.contact_id)
    await sendPush({
      accountId: f.account_id,
      userId: f.assigned_to ?? undefined,
      payload: buildFollowUpPayload({
        followUpId: f.id,
        contactName: c?.name,
        contactPhone: c?.phone,
        note: f.note,
        assigned: Boolean(f.assigned_to),
      }),
    })
    reminded++
  }
  return reminded
}
