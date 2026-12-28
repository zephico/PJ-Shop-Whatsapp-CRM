import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { parseCreateInput, type FollowUpRow } from '@/lib/follow-ups/plan'

export const runtime = 'nodejs'

const LIST_LIMIT = 500

/**
 * GET /api/follow-ups?scope=mine|all&status=open|done
 * Follow-ups of the caller's account, soonest due first, with the
 * customer's name and the owner's name filled in.
 */
export async function GET(request: Request) {
  try {
    const { supabase, userId, accountId } = await getCurrentAccount()
    const url = new URL(request.url)
    const status = url.searchParams.get('status') === 'done' ? 'done' : 'open'
    const mine = url.searchParams.get('scope') === 'mine'

    let query = supabase
      .from('follow_ups')
      .select('*')
      .eq('account_id', accountId)
      .eq('status', status)
      .order('due_at', { ascending: status === 'open' })
      .limit(LIST_LIMIT)
    if (mine) query = query.eq('assigned_to', userId)
    const { data, error } = await query
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })
    const rows = (data ?? []) as FollowUpRow[]

    const contactIds = [...new Set(rows.map((r) => r.contact_id))]
    const userIds = [...new Set(rows.map((r) => r.assigned_to).filter((v): v is string => Boolean(v)))]
    const [contacts, profiles] = await Promise.all([
      contactIds.length
        ? supabase.from('contacts').select('id, name, phone').in('id', contactIds)
        : Promise.resolve({ data: [] as { id: string; name: string | null; phone: string }[] }),
      userIds.length
        ? supabase.from('profiles').select('user_id, full_name').eq('account_id', accountId).in('user_id', userIds)
        : Promise.resolve({ data: [] as { user_id: string; full_name: string | null }[] }),
    ])
    const contactById = new Map((contacts.data ?? []).map((c) => [c.id, c]))
    const nameByUser = new Map((profiles.data ?? []).map((p) => [p.user_id, p.full_name]))

    return NextResponse.json({
      follow_ups: rows.map((r) => ({
        ...r,
        contact_name: contactById.get(r.contact_id)?.name ?? null,
        contact_phone: contactById.get(r.contact_id)?.phone ?? null,
        assignee_name: r.assigned_to ? (nameByUser.get(r.assigned_to) ?? null) : null,
      })),
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** POST /api/follow-ups — create a follow-up (agents and above). */
export async function POST(request: Request) {
  try {
    const { supabase, userId, accountId } = await requireRole('agent')
    const parsed = parseCreateInput(await request.json().catch(() => null))
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })

    // The customer and the owner must belong to this account.
    const { data: contact } = await supabase
      .from('contacts')
      .select('id')
      .eq('id', parsed.contact_id)
      .eq('account_id', accountId)
      .maybeSingle()
    if (!contact) return NextResponse.json({ error: 'Customer not found' }, { status: 404 })

    if (parsed.assigned_to) {
      const { data: member } = await supabase
        .from('profiles')
        .select('user_id')
        .eq('account_id', accountId)
        .eq('user_id', parsed.assigned_to)
        .maybeSingle()
      if (!member) return NextResponse.json({ error: 'That person is not on your team' }, { status: 400 })
    }

    const { data: conv } = await supabase
      .from('conversations')
      .select('id')
      .eq('contact_id', parsed.contact_id)
      .order('last_message_at', { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle()

    const { data, error } = await supabase
      .from('follow_ups')
      .insert({
        account_id: accountId,
        contact_id: parsed.contact_id,
        conversation_id: conv?.id ?? null,
        assigned_to: parsed.assigned_to,
        created_by: userId,
        note: parsed.note,
        due_at: parsed.due_at,
      })
      .select('*')
      .single()
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })
    return NextResponse.json({ follow_up: data }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
