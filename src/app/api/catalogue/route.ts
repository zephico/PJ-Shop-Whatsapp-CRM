import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { parseFilters } from '@/lib/catalogue/plan'
import { CatalogueNotConfiguredError, getCataloguePage } from '@/lib/catalogue/storefront'

export const runtime = 'nodejs'

/**
 * GET /api/catalogue?q=&category=&metal=&purity=&gender=&inStock=0|1&page=
 * One page (24) of the storefront's products, with photos. Read live from
 * the storefront; any signed-in member can read.
 */
export async function GET(request: Request) {
  try {
    const { accountId } = await getCurrentAccount()
    const filters = parseFilters(new URL(request.url).searchParams)
    const page = await getCataloguePage(filters, accountId)
    return NextResponse.json(page, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    if (err instanceof CatalogueNotConfiguredError) {
      return NextResponse.json({ error: err.message }, { status: 503 })
    }
    if (err instanceof Error && err.message.startsWith('Storefront ')) {
      console.error('[catalogue]', err.message)
      return NextResponse.json({ error: 'The storefront could not be reached. Try again in a minute.' }, { status: 502 })
    }
    return toErrorResponse(err)
  }
}
