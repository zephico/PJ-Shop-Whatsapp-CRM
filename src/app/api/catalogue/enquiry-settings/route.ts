import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'

export const runtime = 'nodejs'

/** GET: is auto-assign on, and who is in the round-robin. Any member. */
export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const [settings, pool] = await Promise.all([
      supabase.from('enquiry_settings').select('auto_assign_enabled').eq('account_id', accountId).maybeSingle(),
      supabase.from('profiles').select('user_id, full_name, account_role').eq('account_id', accountId).in('account_role', ['agent', 'admin']),
    ])
    return NextResponse.json({
      autoAssign: settings.data?.auto_assign_enabled ?? true,
      pool: (pool.data ?? []).map((p) => ({ id: p.user_id, name: p.full_name || 'Staff' })),
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** PUT { autoAssign: boolean }: admins and owners only. */
export async function PUT(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => null)) as { autoAssign?: unknown } | null
    if (typeof body?.autoAssign !== 'boolean') {
      return NextResponse.json({ error: 'autoAssign must be true or false' }, { status: 400 })
    }
    const { error } = await supabase
      .from('enquiry_settings')
      .upsert({ account_id: accountId, auto_assign_enabled: body.autoAssign, updated_at: new Date().toISOString() })
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })
    return NextResponse.json({ autoAssign: body.autoAssign })
  } catch (err) {
    return toErrorResponse(err)
  }
}
