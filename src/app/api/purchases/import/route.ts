import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { normalizeIndianPhone, type ParsedPurchaseRow } from '@/lib/purchases/parse-purchase-csv'

export const runtime = 'nodejs'
export const maxDuration = 60

const MAX_ROWS = 1000
const CHUNK = 200

/**
 * POST /api/purchases/import { rows: ParsedPurchaseRow[] }
 *
 * Rows come from parsePurchaseCsv in the browser (max 1000 per call).
 * Matches each row to a contact by phone, creating contacts that do
 * not exist yet (not opted in to marketing), upserts purchases by
 * invoice number (re-importing an export is safe) and refreshes
 * purchase_summary for the touched contacts. Agent+.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')
    const limit = checkRateLimit(`purchases-import:${userId}`, { limit: 30, windowMs: 60_000 })
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json()) as { rows?: unknown }
    if (!Array.isArray(body.rows) || body.rows.length === 0) {
      return NextResponse.json({ error: 'rows must be a non-empty array' }, { status: 400 })
    }
    if (body.rows.length > MAX_ROWS) {
      return NextResponse.json({ error: `At most ${MAX_ROWS} rows per request` }, { status: 400 })
    }

    // Re-validate: never trust the browser's parse.
    const rows: ParsedPurchaseRow[] = []
    let invalid = 0
    for (const raw of body.rows as Partial<ParsedPurchaseRow>[]) {
      const phone = normalizeIndianPhone(String(raw?.phone ?? ''))
      const amount = Number(raw?.amount)
      const date = String(raw?.purchaseDate ?? '')
      const invoice = String(raw?.invoiceNumber ?? '').trim().slice(0, 100)
      if (!phone || !invoice || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(amount) || amount < 0) {
        invalid++
        continue
      }
      rows.push({
        phone,
        invoiceNumber: invoice,
        purchaseDate: date,
        amount,
        name: raw?.name ? String(raw.name).trim().slice(0, 120) : undefined,
        category: raw?.category ? String(raw.category).trim().slice(0, 80) : undefined,
        items: raw?.items ? String(raw.items).trim().slice(0, 500) : undefined,
      })
    }

    // Resolve contacts by normalized phone.
    const phones = [...new Set(rows.map((r) => r.phone))]
    const contactByPhone = new Map<string, string>()
    for (let i = 0; i < phones.length; i += CHUNK) {
      const part = phones.slice(i, i + CHUNK)
      const { data, error } = await supabase
        .from('contacts')
        .select('id, phone_normalized')
        .eq('account_id', accountId)
        .in('phone_normalized', part)
      if (error) return NextResponse.json({ error: error.message }, { status: 500 })
      for (const c of data ?? []) contactByPhone.set(c.phone_normalized as string, c.id as string)
    }

    const nameByPhone = new Map(rows.filter((r) => r.name).map((r) => [r.phone, r.name!]))
    const missing = phones.filter((p) => !contactByPhone.has(p))
    let contactsCreated = 0
    for (let i = 0; i < missing.length; i += CHUNK) {
      const part = missing.slice(i, i + CHUNK)
      const { data, error } = await supabase
        .from('contacts')
        .insert(
          part.map((phone) => ({
            user_id: userId,
            account_id: accountId,
            phone,
            name: nameByPhone.get(phone) ?? phone,
          })),
        )
        .select('id, phone_normalized')
      if (error) return NextResponse.json({ error: `Creating contacts failed: ${error.message}` }, { status: 500 })
      for (const c of data ?? []) contactByPhone.set(c.phone_normalized as string, c.id as string)
      contactsCreated += data?.length ?? 0
    }

    // Last row wins for a repeated invoice number within the file.
    const byInvoice = new Map<string, ParsedPurchaseRow>()
    for (const r of rows) byInvoice.set(r.invoiceNumber, r)
    const purchaseRows = [...byInvoice.values()]
      .filter((r) => contactByPhone.has(r.phone))
      .map((r) => ({
        account_id: accountId,
        contact_id: contactByPhone.get(r.phone)!,
        invoice_number: r.invoiceNumber,
        purchase_date: r.purchaseDate,
        amount: r.amount,
        category: r.category ?? null,
        items: r.items ?? null,
        source: 'csv_import',
        updated_at: new Date().toISOString(),
      }))

    for (let i = 0; i < purchaseRows.length; i += CHUNK) {
      const { error } = await supabase
        .from('purchases')
        .upsert(purchaseRows.slice(i, i + CHUNK), { onConflict: 'account_id,invoice_number' })
      if (error) return NextResponse.json({ error: `Saving purchases failed: ${error.message}` }, { status: 500 })
    }

    const touched = [...new Set(purchaseRows.map((r) => r.contact_id))]
    for (let i = 0; i < touched.length; i += CHUNK) {
      const { error } = await supabase.rpc('refresh_purchase_summary', {
        p_account_id: accountId,
        p_contact_ids: touched.slice(i, i + CHUNK),
      })
      if (error) return NextResponse.json({ error: `Updating totals failed: ${error.message}` }, { status: 500 })
    }

    return NextResponse.json({
      imported: purchaseRows.length,
      invalid,
      duplicateInvoicesInFile: rows.length - byInvoice.size,
      contactsCreated,
      contactsUpdated: touched.length,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
