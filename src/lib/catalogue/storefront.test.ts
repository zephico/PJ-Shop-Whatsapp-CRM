import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PAGE_SIZE } from './plan'

const TENANT = 'tenant-1'
const json = (body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', ...headers } })

const categories = [
  { id: 'ring', parent_id: null, name: 'Ring', slug: 'ring', image_url: null, sort_order: 0 },
  { id: 'ladies', parent_id: 'ring', name: 'Ladies Ring', slug: 'ladies', image_url: null, sort_order: 0 },
]
const product = (id: string) => ({
  id, name: `P ${id}`, sku: `SKU-${id}`, product_code: id, category_id: 'ladies', metal: 'gold', purity_label: '22K',
  gross_weight: 5, net_weight: null, gender: 'female', in_stock: true, stock_quantity: 1, making_charge_type: 'percent',
  making_charge_value: 12, stone_charge: 0, diamond_charge: 0, pricing_mode: 'enquiry', fixed_price: null, created_at: '2026-12-25T00:00:00Z',
})

let calls: URL[]
/** The call that fetched the page of products (not the filter-options call). */
const pageCall = () =>
  calls.filter((u) => u.pathname.endsWith('/storefront_products') && u.searchParams.get('select')?.includes('name'))[0]!
let imagesFail = false
let stats: Record<string, unknown>[] = []

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: () => ({ select: () => ({ eq: async () => ({ data: stats, error: null }) }) }),
  }),
}))

beforeEach(() => {
  vi.resetModules()
  calls = []
  imagesFail = false
  stats = []
  vi.stubEnv('GOLD_RATES_SUPABASE_URL', 'https://store.example/')
  vi.stubEnv('GOLD_RATES_SUPABASE_ANON_KEY', 'anon')
  vi.stubEnv('GOLD_RATES_TENANT_ID', TENANT)
  vi.stubGlobal('fetch', async (input: URL | string) => {
    const url = new URL(typeof input === 'string' ? input : input.href)
    calls.push(url)
    if (url.pathname.endsWith('/storefront_categories')) return json(categories)
    if (url.pathname.endsWith('/storefront_product_images')) {
      if (imagesFail) return new Response('boom', { status: 500 })
      return json([
        { product_id: 'a', url: 'https://img/a1.jpg', sort_order: 0 },
        { product_id: 'a', url: 'javascript:alert(1)', sort_order: 1 },
        { product_id: 'a', url: 'https://img/a2.jpg', sort_order: 2 },
      ])
    }
    if (url.searchParams.get('select') === 'metal,purity_label,gender') {
      return json([
        { metal: 'gold', purity_label: '22K', gender: 'female' },
        { metal: 'gold', purity_label: '18K', gender: 'male' },
        { metal: 'silver', purity_label: '925', gender: null },
      ])
    }
    const ids = /^in\.\((.*)\)$/.exec(url.searchParams.get('id') ?? '')?.[1]
    if (ids) return json(ids.split(',').filter((id) => id !== 'gone').map(product))
    const offset = Number(url.searchParams.get('offset') ?? 0)
    if (url.searchParams.get('limit') === '200') {
      // a storefront of 5 products: a..e
      const all = ['a', 'b', 'c', 'd', 'e'].map(product)
      return json(all.slice(offset), { 'content-range': `${offset}-4/5` })
    }
    return json([product('a'), product('b')], { 'content-range': '0-1/57' })
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const filters = {
  q: '', category: '', metal: '', purity: '', gender: '', inStock: true, page: 1,
  sort: 'newest' as const, enquiries: 'any' as const, minWeight: 0, maxWeight: 0,
}
const stat = (id: string, total: number, last = '2026-12-20T00:00:00Z', open = 0) => ({
  storefront_product_id: id, total, last_at: last, week: total, month: total, open,
})

describe('getCataloguePage', () => {
  it('reads one page with the total and attaches photos', async () => {
    const { getCataloguePage } = await import('./storefront')
    const page = await getCataloguePage(filters, 'acc')
    expect(page.total).toBe(57)
    expect(page.products.map((p) => p.id)).toEqual(['a', 'b'])
    expect(page.products[0].images).toEqual(['https://img/a1.jpg', 'https://img/a2.jpg']) // javascript: dropped
    expect(page.products[1].images).toEqual([])
  })

  it('scopes every call to the tenant and uses the anon key', async () => {
    const { getCataloguePage } = await import('./storefront')
    await getCataloguePage(filters, 'acc')
    const products = pageCall()
    expect(products.origin + products.pathname).toBe('https://store.example/rest/v1/storefront_products')
    expect(products.searchParams.get('tenant_id')).toBe(`eq.${TENANT}`)
    expect(products.searchParams.get('limit')).toBe(String(PAGE_SIZE))
    const images = calls.find((u) => u.pathname.endsWith('/storefront_product_images'))!
    expect(images.searchParams.get('product_id')).toBe('in.(a,b)')
  })

  it('expands a category to its sub-categories', async () => {
    const { getCataloguePage } = await import('./storefront')
    await getCataloguePage({ ...filters, category: 'ring' }, 'acc')
    const products = pageCall()
    expect(products.searchParams.get('category_id')).toBe('in.(ring,ladies)')
  })

  it('still returns the products when the photos cannot be loaded', async () => {
    imagesFail = true
    const { getCataloguePage } = await import('./storefront')
    const page = await getCataloguePage(filters, 'acc')
    expect(page.products).toHaveLength(2)
    expect(page.products[0].images).toEqual([])
  })
})

describe('enquiry modes', () => {
  it('attaches enquiry counts to products on a normal page', async () => {
    stats = [stat('b', 4)]
    const { getCataloguePage } = await import('./storefront')
    const page = await getCataloguePage(filters, 'acc')
    expect(page.products[0].enquiry).toBeNull()
    expect(page.products[1].enquiry?.total).toBe(4)
  })

  it('most enquired: orders by our counts and drops products the storefront no longer has', async () => {
    stats = [stat('a', 1), stat('c', 9), stat('gone', 5), stat('d', 3)]
    const { getCataloguePage } = await import('./storefront')
    const page = await getCataloguePage({ ...filters, sort: 'most' }, 'acc')
    expect(page.products.map((p) => p.id)).toEqual(['c', 'd', 'a'])
    expect(page.total).toBe(3)
  })

  it('never enquired: skips everything that has an enquiry', async () => {
    stats = [stat('a', 2), stat('c', 1)]
    const { getCataloguePage } = await import('./storefront')
    const page = await getCataloguePage({ ...filters, enquiries: 'never' }, 'acc')
    expect(page.products.map((p) => p.id)).toEqual(['b', 'd', 'e'])
    expect(page.total).toBe(3)
  })

  it('open follow-ups only', async () => {
    stats = [stat('a', 2), stat('c', 1, '2026-12-20T00:00:00Z', 1)]
    const { getCataloguePage } = await import('./storefront')
    const page = await getCataloguePage({ ...filters, enquiries: 'open' }, 'acc')
    expect(page.products.map((p) => p.id)).toEqual(['c'])
  })
})

describe('getCatalogueMeta', () => {
  it('collects metals, purities per metal and genders, and caches', async () => {
    const { getCatalogueMeta } = await import('./storefront')
    const meta = await getCatalogueMeta()
    expect(meta.facets).toEqual({
      metals: ['gold', 'silver'],
      purities: { gold: ['18K', '22K'], silver: ['925'] },
      genders: ['female', 'male'],
    })
    const before = calls.length
    await getCatalogueMeta()
    expect(calls.length).toBe(before)
  })
})

describe('configuration', () => {
  it('refuses to run without the storefront variables', async () => {
    vi.stubEnv('GOLD_RATES_TENANT_ID', '')
    const { getCataloguePage, CatalogueNotConfiguredError } = await import('./storefront')
    await expect(getCataloguePage(filters, 'acc')).rejects.toBeInstanceOf(CatalogueNotConfiguredError)
  })
})
