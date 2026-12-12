import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { findExistingContact } from '@/lib/contacts/dedupe'
import { sendTestGoldAlert } from '@/lib/gold-alerts/runner'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

export const runtime = 'nodejs'

/** POST { phone }: send one test alert to an existing contact. Admin+. */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`gold-alert-test:${userId}`, RATE_LIMITS.broadcast)
    if (!limit.success) return rateLimitResponse(limit)

    const { phone } = (await request.json()) as { phone?: string }
    if (!phone?.trim()) {
      return NextResponse.json({ error: 'Enter a phone number' }, { status: 400 })
    }
    const contact = await findExistingContact(supabase, accountId, phone)
    if (!contact) {
      return NextResponse.json(
        { error: 'No contact with that number. Message the business number from it first.' },
        { status: 404 },
      )
    }

    try {
      const result = await sendTestGoldAlert({ accountId, contactId: contact.id })
      return NextResponse.json({ ok: true, ...result })
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Test send failed' },
        { status: 400 },
      )
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
