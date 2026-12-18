import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'

/**
 * "New designs" for the daily rate campaign: one is shown per day as
 * the alert template's image header (see pickDesignForDay).
 */

function validImageUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value.trim())
    // Meta fetches the image, so it must be public https. Plain http is
    // allowed only for the local stack's storage (never reaches Meta).
    const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost'
    return url.protocol === 'https:' || (local && url.protocol === 'http:') ? url.toString() : null
  } catch {
    return null
  }
}

/** GET: every design, newest first. */
export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const { data, error } = await supabase
      .from('gold_rate_campaign_designs')
      .select('*')
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })
    return NextResponse.json({ designs: data ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** POST { image_url, title? }: add a design. Admin+. */
export async function POST(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const body = (await request.json()) as Record<string, unknown>
    const imageUrl = validImageUrl(body.image_url)
    if (!imageUrl) {
      return NextResponse.json({ error: 'Image must be a public https:// link' }, { status: 400 })
    }
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 120) || null : null
    const { data, error } = await supabase
      .from('gold_rate_campaign_designs')
      .insert({ account_id: accountId, image_url: imageUrl, title })
      .select('*')
      .single()
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })
    return NextResponse.json({ design: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** PATCH { id, active }: pause or resume a design. Admin+. */
export async function PATCH(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const body = (await request.json()) as Record<string, unknown>
    if (typeof body.id !== 'string' || typeof body.active !== 'boolean') {
      return NextResponse.json({ error: 'id and active are required' }, { status: 400 })
    }
    const { error } = await supabase
      .from('gold_rate_campaign_designs')
      .update({ active: body.active })
      .eq('id', body.id)
      .eq('account_id', accountId)
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** DELETE ?id=: remove a design. Admin+. */
export async function DELETE(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const id = new URL(request.url).searchParams.get('id')
    if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 })
    const { error } = await supabase
      .from('gold_rate_campaign_designs')
      .delete()
      .eq('id', id)
      .eq('account_id', accountId)
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
