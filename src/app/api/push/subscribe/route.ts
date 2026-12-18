import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { parseSubscription } from '@/lib/push/validate'

export const runtime = 'nodejs'

/** Most devices one person can keep notifications on for. */
const MAX_DEVICES_PER_USER = 10

/** POST: save this device so it receives push notifications. */
export async function POST(request: Request) {
  try {
    const { userId, accountId } = await getCurrentAccount()
    const body = await request.json().catch(() => null)
    const sub = parseSubscription(body)
    if (!sub) {
      return NextResponse.json({ error: 'Invalid push subscription' }, { status: 400 })
    }
    const userAgent =
      typeof (body as { userAgent?: unknown }).userAgent === 'string'
        ? (body as { userAgent: string }).userAgent.slice(0, 300)
        : null

    // Service role, because the same device can move between logins:
    // the row is re-pointed at whoever is signed in now. user_id and
    // account_id always come from the session, never from the request.
    const db = supabaseAdmin()
    const { error } = await db.from('push_subscriptions').upsert(
      {
        account_id: accountId,
        user_id: userId,
        endpoint: sub.endpoint,
        p256dh: sub.p256dh,
        auth: sub.auth,
        user_agent: userAgent,
      },
      { onConflict: 'endpoint' },
    )
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })

    // Keep only the newest devices.
    const { data: mine } = await db
      .from('push_subscriptions')
      .select('id')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
    const extra = (mine ?? []).slice(MAX_DEVICES_PER_USER).map((r) => r.id as string)
    if (extra.length > 0) await db.from('push_subscriptions').delete().in('id', extra)

    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** DELETE: stop notifications on this device. */
export async function DELETE(request: Request) {
  try {
    const { supabase, userId } = await getCurrentAccount()
    const body = (await request.json().catch(() => null)) as { endpoint?: unknown } | null
    if (!body || typeof body.endpoint !== 'string') {
      return NextResponse.json({ error: 'endpoint is required' }, { status: 400 })
    }
    const { error } = await supabase
      .from('push_subscriptions')
      .delete()
      .eq('endpoint', body.endpoint)
      .eq('user_id', userId)
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
