import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { buildCategoryOptions } from '@/lib/catalogue/plan'
import { CatalogueNotConfiguredError, getCatalogueMeta } from '@/lib/catalogue/storefront'

export const runtime = 'nodejs'

/** GET /api/catalogue/meta — the category tree and the filter options. */
export async function GET() {
  try {
    await getCurrentAccount()
    const { categories, facets } = await getCatalogueMeta()
    return NextResponse.json({ categories: buildCategoryOptions(categories), facets })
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
