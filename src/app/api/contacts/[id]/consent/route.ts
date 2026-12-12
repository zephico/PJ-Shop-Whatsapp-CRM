import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { setMarketingConsent } from '@/lib/marketing/consent'
import { unsubscribeFromGoldAlerts } from '@/lib/gold-alerts/subscriptions'

/**
 * GET   /api/contacts/:id/consent — marketing consent, gold alert
 *       subscription and the consent history for the contact page.
 * PATCH /api/contacts/:id/consent { marketing_opt_in: boolean, note? }
 *       — staff record an opt-in / opt-out (e.g. asked at the counter).
 *       Opting out also stops gold rate alerts.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const { supabase, accountId } = await getCurrentAccount()

    const [{ data: contact }, { data: subscription }, { data: events }] = await Promise.all([
      supabase
        .from('contacts')
        .select('id, marketing_opt_in, marketing_opt_in_at, marketing_opt_in_source, marketing_opt_out_at')
        .eq('id', id)
        .eq('account_id', accountId)
        .maybeSingle(),
      supabase
        .from('gold_rate_subscriptions')
        .select('frequency, active, subscribed_at, last_alert_at')
        .eq('contact_id', id)
        .eq('account_id', accountId)
        .maybeSingle(),
      supabase
        .from('contact_consent_events')
        .select('id, topic, action, source, detail, created_at')
        .eq('contact_id', id)
        .eq('account_id', accountId)
        .order('created_at', { ascending: false })
        .limit(20),
    ])
    if (!contact) return NextResponse.json({ error: 'Contact not found' }, { status: 404 })

    return NextResponse.json({ consent: contact, goldAlerts: subscription, events: events ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const { supabase, accountId, userId } = await requireRole('agent')
    const body = (await request.json()) as { marketing_opt_in?: unknown; note?: unknown }
    if (typeof body.marketing_opt_in !== 'boolean') {
      return NextResponse.json({ error: 'marketing_opt_in must be true or false' }, { status: 400 })
    }
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 200) || null : null

    const { data: contact } = await supabase
      .from('contacts')
      .select('id')
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle()
    if (!contact) return NextResponse.json({ error: 'Contact not found' }, { status: 404 })

    await setMarketingConsent(supabase, {
      accountId,
      contactId: id,
      optIn: body.marketing_opt_in,
      source: 'staff',
      detail: note,
      actorUserId: userId,
    })
    if (!body.marketing_opt_in) {
      await unsubscribeFromGoldAlerts(supabase, {
        accountId,
        contactId: id,
        source: 'staff',
        actorUserId: userId,
      })
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
