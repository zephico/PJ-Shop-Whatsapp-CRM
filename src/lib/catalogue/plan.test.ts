import { describe, expect, it } from 'vitest'
import {
  buildCategoryOptions,
  buildCopyText,
  buildProductQuery,
  categoryWithDescendants,
  cleanSearch,
  formatMaking,
  formatPrice,
  formatStock,
  formatWeight,
  parseFilters,
  parseTotal,
  type StorefrontCategory,
  type StorefrontProduct,
} from './plan'

const cat = (id: string, name: string, parent_id: string | null = null): StorefrontCategory => ({
  id, name, parent_id, slug: null, image_url: null, sort_order: 0,
})
const CATS = [
  cat('ring', 'Ring'),
  cat('ladies', 'Ladies Ring', 'ring'),
  cat('eternity', 'Eternity Rings', 'ladies'),
  cat('gents', 'Gents Ring', 'ring'),
  cat('earring', 'Earring'),
  cat('orphan', 'Orphan', 'missing'),
]

describe('category tree', () => {
  it('lists each parent before its children with a path', () => {
    const o = buildCategoryOptions(CATS)
    expect(o.map((c) => c.id)).toEqual(['earring', 'orphan', 'ring', 'gents', 'ladies', 'eternity'])
    expect(o.find((c) => c.id === 'eternity')).toMatchObject({ depth: 2, path: 'Ring › Ladies Ring › Eternity Rings' })
  })
  it('shows a category with a missing parent at the top level', () => {
    expect(buildCategoryOptions(CATS).find((c) => c.id === 'orphan')?.depth).toBe(0)
  })
  it('survives a cycle without looping forever', () => {
    const cyc = [cat('a', 'A', 'b'), cat('b', 'B', 'a')]
    expect(buildCategoryOptions(cyc)).toEqual([])
    expect(categoryWithDescendants(cyc, 'a').sort()).toEqual(['a', 'b'])
  })
  it('includes every descendant of the chosen category', () => {
    expect(categoryWithDescendants(CATS, 'ring').sort()).toEqual(['eternity', 'gents', 'ladies', 'ring'])
    expect(categoryWithDescendants(CATS, 'earring')).toEqual(['earring'])
  })
})

describe('parseFilters / cleanSearch', () => {
  it('defaults to in-stock, page 1', () => {
    expect(parseFilters(new URLSearchParams())).toMatchObject({ q: '', inStock: true, page: 1, category: '' })
  })
  it('turns in-stock off only with inStock=0', () => {
    expect(parseFilters(new URLSearchParams('inStock=0')).inStock).toBe(false)
  })
  it('drops PostgREST syntax from the search and rejects a bad category id', () => {
    expect(cleanSearch('ring),or=(id.gt.0')).toBe('ringorid.gt.0')
    expect(parseFilters(new URLSearchParams('category=not-a-uuid')).category).toBe('')
  })
  it('clamps silly page numbers', () => {
    expect(parseFilters(new URLSearchParams('page=-4')).page).toBe(1)
    expect(parseFilters(new URLSearchParams('page=99999')).page).toBe(500)
  })
})

describe('buildProductQuery', () => {
  const base = { q: '', category: '', metal: '', purity: '', gender: '', inStock: true, page: 1, sort: 'newest' as const, enquiries: 'any' as const, minWeight: 0, maxWeight: 0 }
  it('always scopes to the tenant and pages by 24', () => {
    const p = buildProductQuery('T1', { ...base, page: 3 }, null)
    expect(p.get('tenant_id')).toBe('eq.T1')
    expect(p.get('limit')).toBe('24')
    expect(p.get('offset')).toBe('48')
    expect(p.get('in_stock')).toBe('eq.true')
  })
  it('adds each filter that is set', () => {
    const p = buildProductQuery('T1', { ...base, metal: 'gold', purity: '22K', gender: 'female', inStock: false }, ['a', 'b'])
    expect(p.get('metal')).toBe('eq.gold')
    expect(p.get('purity_label')).toBe('eq.22K')
    expect(p.get('gender')).toBe('eq.female')
    expect(p.get('category_id')).toBe('in.(a,b)')
    expect(p.has('in_stock')).toBe(false)
  })
  it('sorts and bounds weight', () => {
    const p = buildProductQuery('T1', { ...base, sort: 'weight_desc', minWeight: 2, maxWeight: 10 }, null)
    expect(p.get('order')).toBe('gross_weight.desc.nullslast,id.asc')
    expect(p.get('and')).toBe('(gross_weight.gte.2,gross_weight.lte.10)')
  })
  it('can ask for given ids without paging', () => {
    const p = buildProductQuery('T1', base, null, { ids: ['x', 'y'], paged: false })
    expect(p.get('id')).toBe('in.(x,y)')
    expect(p.has('limit')).toBe(false)
  })
  it('searches name, sku and code', () => {
    const p = buildProductQuery('T1', { ...base, q: 'tiger ring' }, null)
    expect(p.get('or')).toBe('(name.ilike.*tiger*ring*,sku.ilike.*tiger*ring*,product_code.ilike.*tiger*ring*)')
  })
})

describe('parseFilters (enquiry options)', () => {
  it('reads sort, enquiry filter and weights, ignoring junk', () => {
    const f = parseFilters(new URLSearchParams('sort=most&enquiries=never&minWeight=2.5&maxWeight=abc'))
    expect([f.sort, f.enquiries, f.minWeight, f.maxWeight]).toEqual(['most', 'never', 2.5, 0])
    const d = parseFilters(new URLSearchParams('sort=drop&enquiries=x'))
    expect([d.sort, d.enquiries]).toEqual(['newest', 'any'])
  })
})

describe('parseTotal', () => {
  it('reads the total from Content-Range', () => {
    expect(parseTotal('0-23/1234')).toBe(1234)
    expect(parseTotal('*/0')).toBe(0)
    expect(parseTotal(null)).toBeNull()
  })
})

const P: StorefrontProduct = {
  id: 'p1', name: 'Tiger Ring', sku: 'PJ-RING-0002', product_code: 'RING001', category_id: 'ring',
  metal: 'silver', purity_label: '925', gross_weight: 15, net_weight: 15, gender: 'male', in_stock: true,
  stock_quantity: 5, making_charge_type: null, making_charge_value: null, stone_charge: 0, diamond_charge: 0,
  pricing_mode: 'enquiry', fixed_price: null, created_at: '2026-12-09T13:49:29Z',
}

describe('how a product reads', () => {
  it('prefers net weight, falls back to gross', () => {
    expect(formatWeight(P)).toBe('Net 15 g')
    expect(formatWeight({ net_weight: null, gross_weight: 4.4 })).toBe('Gross 4.4 g')
    expect(formatWeight({ net_weight: null, gross_weight: null })).toBeNull()
  })
  it('formats making charges', () => {
    expect(formatMaking({ making_charge_type: 'percent', making_charge_value: 12 })).toBe('12%')
    expect(formatMaking({ making_charge_type: 'per_gram', making_charge_value: 450 })).toBe('450 (per_gram)')
    expect(formatMaking({ making_charge_type: null, making_charge_value: null })).toBeNull()
  })
  it('shows "Price on enquiry" unless there is a fixed price', () => {
    expect(formatPrice(P)).toBe('Price on enquiry')
    expect(formatPrice({ fixed_price: 25000 })).toBe('₹25,000')
  })
  it('describes stock', () => {
    expect(formatStock(P)).toBe('In stock (5)')
    expect(formatStock({ in_stock: false, stock_quantity: 0 })).toBe('Out of stock')
  })
  it('never pastes a non-https photo address (such as an inline data: image)', () => {
    expect(buildCopyText(P, 'Ring', 'data:image/svg+xml;utf8,%3Csvg')).not.toContain('Photo:')
  })
  it('builds a paste-ready summary', () => {
    expect(buildCopyText(P, 'Ring', 'https://x/y.jpg')).toBe(
      'Tiger Ring\nSKU: PJ-RING-0002\nSilver 925 · Net 15 g\nCategory: Ring\nPrice on enquiry\nPhoto: https://x/y.jpg',
    )
  })
})
