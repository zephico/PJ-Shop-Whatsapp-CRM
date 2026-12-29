import { parseEnquiryFilter, parseSort, type CatalogueSort, type EnquiryFilter } from '@/lib/enquiries/plan'

/**
 * Catalogue rules that need no network: category tree, the PostgREST
 * query for a page of products, and how a product reads on screen.
 * Pure functions, easy to test.
 */

export interface StorefrontCategory {
  id: string
  parent_id: string | null
  name: string
  slug: string | null
  image_url: string | null
  sort_order: number | null
}

export interface StorefrontProduct {
  id: string
  name: string
  sku: string | null
  product_code: string | null
  category_id: string | null
  metal: string | null
  purity_label: string | null
  gross_weight: number | null
  net_weight: number | null
  gender: string | null
  in_stock: boolean
  stock_quantity: number | null
  making_charge_type: string | null
  making_charge_value: number | null
  stone_charge: number | null
  diamond_charge: number | null
  pricing_mode: string | null
  fixed_price: number | null
  created_at: string
}

/** Columns we ask the storefront for (all seen in the live table). */
export const PRODUCT_COLUMNS = [
  'id', 'name', 'sku', 'product_code', 'category_id', 'metal', 'purity_label',
  'gross_weight', 'net_weight', 'gender', 'in_stock', 'stock_quantity',
  'making_charge_type', 'making_charge_value', 'stone_charge', 'diamond_charge',
  'pricing_mode', 'fixed_price', 'created_at',
] as const

export const PAGE_SIZE = 24

// ---- categories --------------------------------------------------

export interface CategoryOption {
  id: string
  name: string
  depth: number
  /** "Ring › Ladies Ring" */
  path: string
}

const byName = (a: StorefrontCategory, b: StorefrontCategory) =>
  (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.name.localeCompare(b.name)

/** Flat, display-ordered list: each parent followed by its children. */
export function buildCategoryOptions(categories: StorefrontCategory[]): CategoryOption[] {
  const ids = new Set(categories.map((c) => c.id))
  const children = new Map<string | null, StorefrontCategory[]>()
  for (const c of categories) {
    // A category whose parent is missing is shown at the top level.
    const key = c.parent_id && ids.has(c.parent_id) ? c.parent_id : null
    children.set(key, [...(children.get(key) ?? []), c])
  }
  const out: CategoryOption[] = []
  const seen = new Set<string>()
  const walk = (parent: string | null, depth: number, trail: string[]) => {
    for (const c of (children.get(parent) ?? []).sort(byName)) {
      if (seen.has(c.id)) continue // guards against a cycle in the data
      seen.add(c.id)
      const path = [...trail, c.name]
      out.push({ id: c.id, name: c.name, depth, path: path.join(' › ') })
      walk(c.id, depth + 1, path)
    }
  }
  walk(null, 0, [])
  return out
}

/** The category and everything under it, so "Ring" includes "Ladies Ring". */
export function categoryWithDescendants(categories: StorefrontCategory[], id: string): string[] {
  const result = new Set<string>([id])
  let grew = true
  while (grew) {
    grew = false
    for (const c of categories) {
      if (c.parent_id && result.has(c.parent_id) && !result.has(c.id)) {
        result.add(c.id)
        grew = true
      }
    }
  }
  return [...result]
}

// ---- query -------------------------------------------------------

export interface CatalogueFilters {
  q: string
  category: string
  metal: string
  purity: string
  gender: string
  inStock: boolean
  page: number
  sort: CatalogueSort
  enquiries: EnquiryFilter
  /** grams, 0 = no limit */
  minWeight: number
  maxWeight: number
}

function parseWeight(value: string | null): number {
  const n = Number.parseFloat(value ?? '')
  return Number.isFinite(n) && n > 0 ? Math.min(n, 100_000) : 0
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Letters, digits, space and a few safe marks only: no PostgREST syntax. */
export function cleanFilterValue(value: string | null | undefined, max = 60): string {
  return (value ?? '').replace(/[^\p{L}\p{N} ._\-/]/gu, '').trim().slice(0, max)
}

export function cleanSearch(value: string | null | undefined): string {
  return cleanFilterValue(value, 60)
}

export function parseFilters(params: URLSearchParams): CatalogueFilters {
  const page = Number.parseInt(params.get('page') ?? '1', 10)
  const category = params.get('category') ?? ''
  return {
    q: cleanSearch(params.get('q')),
    category: UUID_RE.test(category) ? category : '',
    metal: cleanFilterValue(params.get('metal')),
    purity: cleanFilterValue(params.get('purity')),
    gender: cleanFilterValue(params.get('gender')),
    inStock: params.get('inStock') !== '0',
    page: Number.isFinite(page) && page > 0 ? Math.min(page, 500) : 1,
    sort: parseSort(params.get('sort')),
    enquiries: parseEnquiryFilter(params.get('enquiries')),
    minWeight: parseWeight(params.get('minWeight')),
    maxWeight: parseWeight(params.get('maxWeight')),
  }
}

const STOREFRONT_ORDER: Partial<Record<CatalogueSort, string>> = {
  newest: 'created_at.desc,id.asc',
  name: 'name.asc,id.asc',
  weight_asc: 'gross_weight.asc.nullslast,id.asc',
  weight_desc: 'gross_weight.desc.nullslast,id.asc',
}

/** Query string for one page of products. `categoryIds` is already expanded. */
export function buildProductQuery(
  tenantId: string,
  filters: CatalogueFilters,
  categoryIds: string[] | null,
  options: { ids?: string[]; paged?: boolean } = {},
): URLSearchParams {
  const p = new URLSearchParams()
  p.set('tenant_id', `eq.${tenantId}`)
  p.set('select', PRODUCT_COLUMNS.join(','))
  if (filters.inStock) p.set('in_stock', 'eq.true')
  if (filters.metal) p.set('metal', `eq.${filters.metal}`)
  if (filters.purity) p.set('purity_label', `eq.${filters.purity}`)
  if (filters.gender) p.set('gender', `eq.${filters.gender}`)
  if (categoryIds && categoryIds.length > 0) p.set('category_id', `in.(${categoryIds.join(',')})`)
  if (filters.q) {
    const term = filters.q.replace(/ /g, '*')
    p.set('or', `(name.ilike.*${term}*,sku.ilike.*${term}*,product_code.ilike.*${term}*)`)
  }
  // Two bounds on the same column need `and=(...)`: a repeated key would overwrite.
  const bounds: string[] = []
  if (filters.minWeight > 0) bounds.push(`gross_weight.gte.${filters.minWeight}`)
  if (filters.maxWeight > 0) bounds.push(`gross_weight.lte.${filters.maxWeight}`)
  if (bounds.length > 0) p.set('and', `(${bounds.join(',')})`)
  if (options.ids) p.set('id', `in.(${options.ids.join(',')})`)
  p.set('order', STOREFRONT_ORDER[filters.sort] ?? 'created_at.desc,id.asc')
  if (options.paged !== false) {
    p.set('limit', String(PAGE_SIZE))
    p.set('offset', String((filters.page - 1) * PAGE_SIZE))
  }
  return p
}

/** Total from a PostgREST `Content-Range` header such as "0-23/1234". */
export function parseTotal(contentRange: string | null): number | null {
  const m = /\/(\d+)$/.exec(contentRange ?? '')
  return m ? Number(m[1]) : null
}

// ---- how a product reads ---------------------------------------

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : (v as number)
  return typeof n === 'number' && Number.isFinite(n) ? n : null
}

const trim = (n: number) => String(Number(n.toFixed(3)))

export function formatWeight(p: Pick<StorefrontProduct, 'net_weight' | 'gross_weight'>): string | null {
  const net = num(p.net_weight)
  if (net !== null) return `Net ${trim(net)} g`
  const gross = num(p.gross_weight)
  return gross !== null ? `Gross ${trim(gross)} g` : null
}

export function formatMetal(p: Pick<StorefrontProduct, 'metal' | 'purity_label'>): string | null {
  const metal = p.metal ? p.metal.charAt(0).toUpperCase() + p.metal.slice(1) : ''
  return [metal, p.purity_label].filter(Boolean).join(' ') || null
}

export function formatMaking(p: Pick<StorefrontProduct, 'making_charge_type' | 'making_charge_value'>): string | null {
  const value = num(p.making_charge_value)
  if (value === null || !p.making_charge_type) return null
  return p.making_charge_type === 'percent' ? `${trim(value)}%` : `${trim(value)} (${p.making_charge_type})`
}

export function formatPrice(p: Pick<StorefrontProduct, 'fixed_price'>): string {
  const price = num(p.fixed_price)
  return price !== null && price > 0
    ? `₹${price.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
    : 'Price on enquiry'
}

export function formatStock(p: Pick<StorefrontProduct, 'in_stock' | 'stock_quantity'>): string {
  if (!p.in_stock) return 'Out of stock'
  const q = num(p.stock_quantity)
  return q !== null ? `In stock (${q})` : 'In stock'
}

/** Text a salesperson can paste into a WhatsApp chat. */
export function buildCopyText(
  p: StorefrontProduct,
  categoryPath: string | null,
  imageUrl: string | null,
): string {
  const lines = [
    p.name,
    p.sku ? `SKU: ${p.sku}` : null,
    [formatMetal(p), formatWeight(p)].filter(Boolean).join(' · ') || null,
    categoryPath ? `Category: ${categoryPath}` : null,
    formatPrice(p),
    imageUrl && /^https:\/\//i.test(imageUrl) ? `Photo: ${imageUrl}` : null,
  ]
  return lines.filter((l): l is string => Boolean(l)).join('\n')
}
