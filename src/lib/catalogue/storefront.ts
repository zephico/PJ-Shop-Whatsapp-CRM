import { supabaseAdmin } from '@/lib/supabase/admin'
import { isGoldRatesConfigured } from '@/lib/whatsapp/external-gold-rates'
import {
  buildProductQuery,
  PAGE_SIZE,
  categoryWithDescendants,
  parseTotal,
  type CatalogueFilters,
  type StorefrontCategory,
  type StorefrontProduct,
} from './plan'
import { isRankedMode, rankedIds, type EnquiryStat } from '@/lib/enquiries/plan'

/**
 * Live reads from the storefront's Supabase project, using the same three
 * variables as the gold rates (GOLD_RATES_SUPABASE_URL, _ANON_KEY and
 * GOLD_RATES_TENANT_ID). Nothing is copied into our database.
 */

const REQUEST_TIMEOUT_MS = 8_000
const META_TTL_MS = 5 * 60_000
const MAX_META_ROWS = 20_000

export class CatalogueNotConfiguredError extends Error {
  constructor() {
    super('The product catalogue is not connected to the storefront yet.')
    this.name = 'CatalogueNotConfiguredError'
  }
}

export function isCatalogueConfigured(): boolean {
  return isGoldRatesConfigured()
}

function readConfig() {
  // Static env access so Next.js inlines the values at build time
  // (Amplify does not pass env vars to the SSR runtime).
  const url = process.env.GOLD_RATES_SUPABASE_URL?.trim().replace(/\/+$/, '')
  const anonKey = process.env.GOLD_RATES_SUPABASE_ANON_KEY?.trim()
  const tenantId = process.env.GOLD_RATES_TENANT_ID?.trim()
  if (!url || !anonKey || !tenantId) throw new CatalogueNotConfiguredError()
  return { url, anonKey, tenantId }
}

async function rest(table: string, params: URLSearchParams, extraHeaders: Record<string, string> = {}) {
  const { url, anonKey } = readConfig()
  const endpoint = new URL(`${url}/rest/v1/${table}`)
  endpoint.search = params.toString()
  const response = await fetch(endpoint, {
    headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}`, Accept: 'application/json', ...extraHeaders },
    cache: 'no-store',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new Error(`Storefront ${table}: HTTP ${response.status} ${body.slice(0, 200)}`)
  }
  return response
}

// ---- categories + filter options (cached) ---------------------------

export interface CatalogueFacets {
  metals: string[]
  /** purity labels per metal */
  purities: Record<string, string[]>
  genders: string[]
}

export interface CatalogueMeta {
  categories: StorefrontCategory[]
  facets: CatalogueFacets
}

let metaCache: { expiresAt: number; meta: CatalogueMeta } | null = null

async function loadCategories(): Promise<StorefrontCategory[]> {
  const { tenantId } = readConfig()
  const p = new URLSearchParams({
    tenant_id: `eq.${tenantId}`,
    select: 'id,parent_id,name,slug,image_url,sort_order',
    order: 'sort_order.asc,name.asc',
    limit: '1000',
  })
  return (await (await rest('storefront_categories', p)).json()) as StorefrontCategory[]
}

async function loadFacets(): Promise<CatalogueFacets> {
  const { tenantId } = readConfig()
  const metals = new Set<string>()
  const genders = new Set<string>()
  const purities = new Map<string, Set<string>>()
  for (let offset = 0; offset < MAX_META_ROWS; offset += 1000) {
    const p = new URLSearchParams({
      tenant_id: `eq.${tenantId}`,
      select: 'metal,purity_label,gender',
      order: 'id.asc',
      limit: '1000',
      offset: String(offset),
    })
    const rows = (await (await rest('storefront_products', p)).json()) as {
      metal: string | null
      purity_label: string | null
      gender: string | null
    }[]
    for (const r of rows) {
      if (r.metal) {
        metals.add(r.metal)
        if (r.purity_label) purities.set(r.metal, (purities.get(r.metal) ?? new Set()).add(r.purity_label))
      }
      if (r.gender) genders.add(r.gender)
    }
    if (rows.length < 1000) break
  }
  const sorted = (s: Iterable<string>) => [...s].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  return {
    metals: sorted(metals),
    purities: Object.fromEntries([...purities].map(([m, set]) => [m, sorted(set)])),
    genders: sorted(genders),
  }
}

export async function getCatalogueMeta(): Promise<CatalogueMeta> {
  if (metaCache && metaCache.expiresAt > Date.now()) return metaCache.meta
  const [categories, facets] = await Promise.all([loadCategories(), loadFacets()])
  const meta = { categories, facets }
  metaCache = { expiresAt: Date.now() + META_TTL_MS, meta }
  return meta
}

// ---- one page of products ------------------------------------------

export interface CatalogueProduct extends StorefrontProduct {
  images: string[]
  enquiry: EnquiryStat | null
}

export interface CataloguePage {
  products: CatalogueProduct[]
  total: number | null
  page: number
}

const ID_CHUNK = 100
/** "Never enquired" walks the storefront; stop after this many rows. */
const MAX_WALK_ROWS = 5_000

async function loadEnquiryStats(accountId: string): Promise<EnquiryStat[]> {
  const { data, error } = await supabaseAdmin()
    .from('product_enquiry_summary')
    .select('storefront_product_id,total,last_at,week,month,open')
    .eq('account_id', accountId)
  if (error) {
    // The catalogue still works without enquiry numbers.
    console.error('[catalogue] could not load enquiry stats:', error.message)
    return []
  }
  return (data ?? []).map((r: Record<string, unknown>) => ({
    storefront_product_id: String(r.storefront_product_id),
    total: Number(r.total) || 0,
    last_at: String(r.last_at),
    week: Number(r.week) || 0,
    month: Number(r.month) || 0,
    open: Number(r.open) || 0,
  }))
}

async function loadImages(rows: StorefrontProduct[]): Promise<Map<string, string[]>> {
  const imagesByProduct = new Map<string, string[]>()
  if (rows.length === 0) return imagesByProduct
  const imageParams = new URLSearchParams({
    product_id: `in.(${rows.map((r) => r.id).join(',')})`,
    select: 'product_id,url,sort_order',
    order: 'sort_order.asc',
    limit: '1000',
  })
  try {
    const images = (await (await rest('storefront_product_images', imageParams)).json()) as {
      product_id: string
      url: string
    }[]
    for (const img of images) {
      if (typeof img.url !== 'string' || !/^(https:\/\/|data:image\/)/i.test(img.url)) continue
      imagesByProduct.set(img.product_id, [...(imagesByProduct.get(img.product_id) ?? []), img.url])
    }
  } catch (err) {
    // Photos are a nicety: show the products without them rather than fail.
    console.error('[catalogue] could not load product images:', err instanceof Error ? err.message : err)
  }
  return imagesByProduct
}

export async function getCataloguePage(filters: CatalogueFilters, accountId: string): Promise<CataloguePage> {
  const { tenantId } = readConfig()
  const { categories } = await getCatalogueMeta()
  const categoryIds = filters.category ? categoryWithDescendants(categories, filters.category) : null
  const stats = await loadEnquiryStats(accountId)
  const statById = new Map(stats.map((s) => [s.storefront_product_id, s]))
  const start = (filters.page - 1) * PAGE_SIZE

  let rows: StorefrontProduct[] = []
  let total: number | null = null

  if (isRankedMode(filters.sort, filters.enquiries)) {
    // Start from the enquiry data: its order is the page order. The other
    // filters are applied by the storefront; ids it drops just fall out.
    const wanted = rankedIds(stats, filters.enquiries, filters.sort)
    const found = new Map<string, StorefrontProduct>()
    for (let i = 0; i < wanted.length; i += ID_CHUNK) {
      const chunk = wanted.slice(i, i + ID_CHUNK)
      const p = buildProductQuery(tenantId, filters, categoryIds, { ids: chunk, paged: false })
      p.set('limit', String(ID_CHUNK))
      for (const r of (await (await rest('storefront_products', p)).json()) as StorefrontProduct[]) found.set(r.id, r)
    }
    const ordered = wanted.map((id) => found.get(id)).filter((r): r is StorefrontProduct => !!r)
    total = ordered.length
    rows = ordered.slice(start, start + PAGE_SIZE)
  } else if (filters.enquiries === 'never') {
    // Everything that matches, minus what has been enquired about.
    const enquired = new Set(stats.filter((s) => s.total > 0).map((s) => s.storefront_product_id))
    const kept: StorefrontProduct[] = []
    const need = start + PAGE_SIZE
    let seen = 0
    let storefrontTotal: number | null = null
    for (let offset = 0; offset < MAX_WALK_ROWS && kept.length < need; offset += 200) {
      const p = buildProductQuery(tenantId, filters, categoryIds, { paged: false })
      p.set('limit', '200')
      p.set('offset', String(offset))
      const response = await rest('storefront_products', p, { Prefer: 'count=exact' })
      storefrontTotal = parseTotal(response.headers.get('content-range'))
      const batch = (await response.json()) as StorefrontProduct[]
      seen += batch.length
      for (const r of batch) if (!enquired.has(r.id)) kept.push(r)
      if (batch.length < 200) break
    }
    rows = kept.slice(start, start + PAGE_SIZE)
    // Exact once the walk reached the end; otherwise an honest lower bound.
    total = storefrontTotal !== null && seen >= storefrontTotal ? kept.length : Math.max(kept.length, start + rows.length)
  } else {
    const response = await rest('storefront_products', buildProductQuery(tenantId, filters, categoryIds), {
      Prefer: 'count=exact',
    })
    rows = (await response.json()) as StorefrontProduct[]
    total = parseTotal(response.headers.get('content-range'))
  }

  const imagesByProduct = await loadImages(rows)
  return {
    products: rows.map((r) => ({
      ...r,
      images: imagesByProduct.get(r.id) ?? [],
      enquiry: statById.get(r.id) ?? null,
    })),
    total,
    page: filters.page,
  }
}

// ---- one product, for an enquiry ------------------------------------

export interface EnquiredProduct {
  id: string
  name: string
  sku: string | null
}

/** Escape what PostgREST treats as syntax inside an `ilike` value. */
function likeLiteral(value: string): string {
  return value.replace(/[\\%_*,()]/g, ' ').replace(/\s+/g, ' ').trim()
}

/**
 * Find the product a customer asked about: by SKU first, then by exact
 * (case-insensitive) name. Never throws: a slow or missing storefront just
 * means "not found", and the enquiry is still recorded with what the
 * customer wrote.
 */
export async function findStorefrontProduct(hit: { sku?: string; name?: string }): Promise<EnquiredProduct | null> {
  if (!isCatalogueConfigured()) return null
  try {
    const { tenantId } = readConfig()
    const lookup = async (column: 'sku' | 'name', filter: string) => {
      const p = new URLSearchParams({
        tenant_id: `eq.${tenantId}`,
        select: 'id,name,sku',
        [column]: filter,
        limit: '1',
      })
      const rows = (await (await rest('storefront_products', p)).json()) as EnquiredProduct[]
      return rows[0] ?? null
    }
    if (hit.sku) {
      const bySku = await lookup('sku', `eq.${hit.sku}`)
      if (bySku) return bySku
    }
    const name = hit.name ? likeLiteral(hit.name) : ''
    return name ? await lookup('name', `ilike.${name}`) : null
  } catch (err) {
    console.error('[catalogue] product lookup failed:', err instanceof Error ? err.message : err)
    return null
  }
}

/**
 * Products whose name contains every one of these words (any order). At most
 * three come back: enough to tell "exactly one" from "several". Never throws.
 */
export async function searchStorefrontByWords(tokens: string[]): Promise<EnquiredProduct[]> {
  if (!isCatalogueConfigured() || tokens.length === 0) return []
  try {
    const { tenantId } = readConfig()
    const safe = tokens.map(likeLiteral).filter(Boolean)
    if (safe.length === 0) return []
    const p = new URLSearchParams({
      tenant_id: `eq.${tenantId}`,
      select: 'id,name,sku',
      and: `(${safe.map((t) => `name.ilike.*${t}*`).join(',')})`,
      order: 'created_at.desc,id.asc',
      limit: '3',
    })
    return (await (await rest('storefront_products', p)).json()) as EnquiredProduct[]
  } catch (err) {
    console.error('[catalogue] product search failed:', err instanceof Error ? err.message : err)
    return []
  }
}
