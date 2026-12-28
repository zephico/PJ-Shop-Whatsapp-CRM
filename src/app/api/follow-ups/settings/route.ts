import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'

export const runtime = 'nodejs'

const DEFAULTS = { auto_interested_enabled: false, auto_due_hours: 24 }

/** GET /api/follow-ups/settings — any member can read. */
export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const { data } = await supabase
      .from('follow_up_settings')
      .select('auto_interested_enabled, auto_due_hours')
      .eq('account_id', accountId)
      .maybeSingle()
    return NextResponse.json({ settings: data ?? DEFAULTS })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** PUT /api/follow-ups/settings — admins and owners only. */
export async function PUT(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const hours = Number(body?.auto_due_hours)
    if (typeof body?.auto_interested_enabled !== 'boolean') {
      return NextResponse.json({ error: 'auto_interested_enabled must be true or false' }, { status: 400 })
    }
    if (!Number.isInteger(hours) || hours < 1 || hours > 720) {
      return NextResponse.json({ error: 'auto_due_hours must be a whole number from 1 to 720' }, { status: 400 })
    }
    const settings = { auto_interested_enabled: body.auto_interested_enabled, auto_due_hours: hours }
    const { error } = await supabase
      .from('follow_up_settings')
      .upsert({ account_id: accountId, ...settings, updated_at: new Date().toISOString() }, { onConflict: 'account_id' })
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })
    return NextResponse.json({ settings })
  } catch (err) {
    return toErrorResponse(err)
  }
}
