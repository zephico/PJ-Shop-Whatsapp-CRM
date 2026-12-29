import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'

export const runtime = 'nodejs'

const LIMIT = 50

/**
 * GET /api/catalogue/enquiries?product=<storefront product id>
 * Who asked about this product, newest first, with the customer's name,
 * the staff member it went to and whether the follow-up is still open.
 */
type Db = Awaited<ReturnType<typeof getCurrentAccount>>['supabase']

/** Enquiries whose follow-up is still open, newest first: the "needs a look" list. */
async function recentOpen(supabase: Db, accountId: string) {
  const { data: opens } = await supabase
    .from('follow_ups')
    .select('id')
    .eq('account_id', accountId)
    .eq('status', 'open')
    .eq('source', 'product_enquiry')
  const openIds = (opens ?? []).map((f) => f.id)
  if (openIds.length === 0) return NextResponse.json({ enquiries: [] })
  const { data } = await supabase
    .from('product_enquiries')
    .select('id, contact_id, product_name, conversation_id, created_at')
    .eq('account_id', accountId)
    .in('follow_up_id', openIds)
    .order('created_at', { ascending: false })
    .limit(5)
  const rows = data ?? []
  const ids = [...new Set(rows.map((r) => r.contact_id))]
  const { data: contacts } = ids.length ? await supabase.from('contacts').select('id, name, phone').in('id', ids) : { data: [] }
  const byId = new Map((contacts ?? []).map((c) => [c.id, c]))
  return NextResponse.json({
    enquiries: rows.map((r) => ({
      id: r.id,
      product: r.product_name,
      customer: byId.get(r.contact_id)?.name || byId.get(r.contact_id)?.phone || 'A customer',
      conversation_id: r.conversation_id,
    })),
  })
}

export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const product = new URL(request.url).searchParams.get('product') ?? ''
    if (!product) return recentOpen(supabase, accountId)
    if (!/^[0-9a-f-]{8,64}$/i.test(product)) return NextResponse.json({ enquiries: [] })

    const { data, error } = await supabase
      .from('product_enquiries')
      .select('id, contact_id, conversation_id, assigned_to, follow_up_id, source, created_at')
      .eq('account_id', accountId)
      .eq('storefront_product_id', product)
      .order('created_at', { ascending: false })
      .limit(LIMIT)
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })
    const rows = data ?? []

    const contactIds = [...new Set(rows.map((r) => r.contact_id))]
    const userIds = [...new Set(rows.map((r) => r.assigned_to).filter((v): v is string => Boolean(v)))]
    const followIds = rows.map((r) => r.follow_up_id).filter((v): v is string => Boolean(v))
    const [contacts, profiles, followUps] = await Promise.all([
      contactIds.length ? supabase.from('contacts').select('id, name, phone').in('id', contactIds) : { data: [] },
      userIds.length
        ? supabase.from('profiles').select('user_id, full_name').eq('account_id', accountId).in('user_id', userIds)
        : { data: [] },
      followIds.length ? supabase.from('follow_ups').select('id, status').in('id', followIds) : { data: [] },
    ])
    const contactById = new Map((contacts.data ?? []).map((c) => [c.id, c]))
    const nameById = new Map((profiles.data ?? []).map((p) => [p.user_id, p.full_name]))
    const statusById = new Map((followUps.data ?? []).map((f) => [f.id, f.status]))

    return NextResponse.json(
      {
        enquiries: rows.map((r) => ({
          id: r.id,
          created_at: r.created_at,
          conversation_id: r.conversation_id,
          customer: contactById.get(r.contact_id)?.name || contactById.get(r.contact_id)?.phone || 'Customer',
          assigned_to: r.assigned_to ? (nameById.get(r.assigned_to) ?? 'Staff') : null,
          open: r.follow_up_id ? statusById.get(r.follow_up_id) === 'open' : false,
        })),
      },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (err) {
    return toErrorResponse(err)
  }
}
