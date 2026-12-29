// Fake storefront catalogue for local runs (never contacts the real store):
// storefront_categories, storefront_products and storefront_product_images,
// served on http://gold-rates.mock/rest/v1/... with just enough PostgREST
// filtering (eq, in, ilike, or, limit, offset, Prefer: count=exact) for the
// Catalogue page. Photos are small inline SVGs.

const T = 'mock'
const cats = [
  ['ring', 'Ring', null], ['ladies', 'Ladies Ring', 'ring'], ['eternity', 'Eternity Rings', 'ladies'],
  ['gents', 'Gents Ring', 'ring'], ['earring', 'Earring', null], ['stud', 'Stud Earrings', 'earring'],
  ['drop', 'Drop Earrings', 'earring'], ['mang', 'Mangalsutra Pendant', null], ['mangp', 'Mangalsutra Pendants', 'mang'],
  ['bangle', 'Bangle', null], ['necklace', 'Necklace', null],
]
const categories = cats.map(([id, name, parent_id]) => ({
  id, tenant_id: T, parent_id, name, slug: name.toLowerCase().replace(/ /g, '-'), sort_order: 0, image_url: null,
}))

const svg = (label, hue) =>
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="hsl(${hue},35%,86%)"/>` +
      `<text x="200" y="210" font-family="sans-serif" font-size="28" fill="hsl(${hue},40%,28%)" text-anchor="middle">${label}</text></svg>`,
  )

const specs = [
  ['RING', 'Tiger Ring', 'ring', 'silver', '925', 'male'], ['RING', 'Ladies Solitaire Ring', 'ladies', 'gold', '22K', 'female'],
  ['RING', 'Eternity Band', 'eternity', 'gold', '18K', 'female'], ['RING', 'Gents Signet Ring', 'gents', 'gold', '22K', 'male'],
  ['EARR', 'Stud Earrings', 'stud', 'gold', '22K', 'female'], ['EARR', 'Jhumka Drop Earrings', 'drop', 'gold', '22K', 'female'],
  ['MANG', 'Mangalsutra Pendant with Earrings', 'mangp', 'gold', '22K', 'female'], ['BANG', 'Plain Gold Bangle', 'bangle', 'gold', '22K', 'female'],
  ['NECK', 'Silver Chain Necklace', 'necklace', 'silver', '925', 'female'],
]
const products = []
for (let i = 0; i < 60; i++) {
  const [code, name, category_id, metal, purity_label, gender] = specs[i % specs.length]
  const n = String(i + 1).padStart(3, '0')
  const weight = Math.round((3 + ((i * 37) % 180) / 10) * 10) / 10
  products.push({
    id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, tenant_id: T, category_id,
    product_code: `${code}${n}`, sku: `PJ-${code}-${String(1000 + i)}`, name: `${name} ${n}`,
    pricing_mode: 'enquiry', metal, purity_label, gross_weight: weight, net_weight: i % 3 === 0 ? weight : null,
    making_charge_type: i % 4 === 0 ? null : 'percent', making_charge_value: i % 4 === 0 ? null : 12 + (i % 3) * 3,
    stone_charge: 0, diamond_charge: 0, fixed_price: null, gender, in_stock: i % 7 !== 0,
    stock_quantity: i % 7 === 0 ? 0 : 1 + (i % 5), created_at: new Date(Date.UTC(2026, 11, 25) - i * 3_600_000).toISOString(),
  })
}
const images = products.flatMap((p, i) =>
  i % 9 === 8 ? [] : Array.from({ length: 1 + (i % 3) }, (_, k) => ({
    id: `${p.id}-img${k}`, product_id: p.id, sort_order: k, url: svg(`${p.name.slice(0, 18)} (${k + 1})`, (i * 47) % 360),
  })),
)

const TABLES = { storefront_categories: categories, storefront_products: products, storefront_product_images: images }

const likeToRegex = (pat) =>
  new RegExp('^' + pat.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$', 'i')

function matches(row, key, value) {
  if (['tenant_id', 'select', 'order', 'limit', 'offset'].includes(key) && key !== 'tenant_id') return true
  if (key === 'tenant_id') return value === `eq.${T}` || value.startsWith('eq.')
  if (key === 'or') {
    const inner = value.replace(/^\(|\)$/g, '')
    return inner.split(',').some((part) => {
      const [col, op, ...rest] = part.split('.')
      return op === 'ilike' && likeToRegex(rest.join('.')).test(String(row[col] ?? ''))
    })
  }
  if (key === 'and') {
    return value.replace(/^\(|\)$/g, '').split(',').every((part) => {
      const [col, op, ...rest] = part.split('.')
      const v = rest.join('.')
      if (op === 'ilike') return likeToRegex(v).test(String(row[col] ?? ''))
      const n = Number(row[col])
      if (op === 'gte') return n >= Number(v)
      if (op === 'lte') return n <= Number(v)
      return true
    })
  }
  if (value.startsWith('eq.')) return String(row[key]) === value.slice(3)
  if (value.startsWith('ilike.')) return likeToRegex(value.slice(6)).test(String(row[key] ?? ''))
  if (value.startsWith('in.(')) return value.slice(4, -1).split(',').includes(String(row[key]))
  return true
}

/** Returns a Response for a mock storefront table call, or null if not one. */
export function mockCatalogue(urlString, init = {}) {
  const url = new URL(urlString)
  const table = url.pathname.replace('/rest/v1/', '')
  const all = TABLES[table]
  if (!all) return null
  let rows = all.filter((row) => [...url.searchParams].every(([k, v]) => matches(row, k, v)))
  const total = rows.length
  const offset = Number(url.searchParams.get('offset') || 0)
  const limit = Number(url.searchParams.get('limit') || 1000)
  rows = rows.slice(offset, offset + limit)
  const headers = { 'content-type': 'application/json' }
  const prefer = new Headers(init.headers || {}).get('prefer') || ''
  if (prefer.includes('count=exact')) headers['content-range'] = `${rows.length ? offset : '*'}-${offset + Math.max(rows.length - 1, 0)}/${total}`
  return new Response(JSON.stringify(rows), { status: 200, headers })
}
