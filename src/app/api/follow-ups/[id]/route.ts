import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { isUuid, parsePatchInput } from '@/lib/follow-ups/plan'

export const runtime = 'nodejs'

/**
 * PATCH /api/follow-ups/:id
 *   { action: 'done' | 'reopen' }
 *   { action: 'snooze', preset: '1h' | 'tomorrow' | '3d' | '1w' }  (or due_at)
 *   { note?, due_at?, assigned_to? }                                (edit)
 * A new due time (snooze or edit) re-arms the reminder.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, userId, accountId } = await requireRole('agent')
    const { id } = await params
    if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const parsed = parsePatchInput(await request.json().catch(() => null))
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })

    const now = new Date().toISOString()
    let update: Record<string, unknown>
    switch (parsed.kind) {
      case 'done':
        update = { status: 'done', completed_at: now, completed_by: userId }
        break
      case 'reopen':
        update = { status: 'open', completed_at: null, completed_by: null, reminded_at: null }
        break
      case 'snooze':
        update = { due_at: parsed.due_at, reminded_at: null }
        break
      case 'edit': {
        update = { ...parsed.changes }
        if (parsed.changes.due_at) update.reminded_at = null
        if (parsed.changes.assigned_to) {
          const { data: member } = await supabase
            .from('profiles')
            .select('user_id')
            .eq('account_id', accountId)
            .eq('user_id', parsed.changes.assigned_to)
            .maybeSingle()
          if (!member) return NextResponse.json({ error: 'That person is not on your team' }, { status: 400 })
        }
        break
      }
    }

    const { data, error } = await supabase
      .from('follow_ups')
      .update({ ...update, updated_at: now })
      .eq('id', id)
      .eq('account_id', accountId)
      .select('*')
      .maybeSingle()
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })
    if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json({ follow_up: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** DELETE /api/follow-ups/:id */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, accountId } = await requireRole('agent')
    const { id } = await params
    if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const { error } = await supabase.from('follow_ups').delete().eq('id', id).eq('account_id', accountId)
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
