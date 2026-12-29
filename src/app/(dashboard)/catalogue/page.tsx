'use client'

import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { BookOpen, ChevronLeft, ChevronRight, Loader2, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { PAGE_SIZE, type CategoryOption } from '@/lib/catalogue/plan'
import type { CatalogueFacets, CataloguePage, CatalogueProduct } from '@/lib/catalogue/storefront'
import { ProductCard } from '@/components/catalogue/product-card'
import { AutoAssignCard } from '@/components/catalogue/auto-assign-card'
import { ProductDialog } from '@/components/catalogue/product-dialog'

interface Meta {
  categories: CategoryOption[]
  facets: CatalogueFacets
}

const SELECT_CLASS =
  'h-8 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30'

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

export default function CataloguePage() {
  const [meta, setMeta] = useState<Meta | null>(null)
  const [data, setData] = useState<CataloguePage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<CatalogueProduct | null>(null)

  const [search, setSearch] = useState('')
  const [q, setQ] = useState('')
  const [category, setCategory] = useState('')
  const [metal, setMetal] = useState('')
  const [purity, setPurity] = useState('')
  const [gender, setGender] = useState('')
  const [inStock, setInStock] = useState(true)
  const [page, setPage] = useState(1)
  const [sort, setSort] = useState('newest')
  const [enquiries, setEnquiries] = useState('any')
  const [minWeight, setMinWeight] = useState('')
  const [maxWeight, setMaxWeight] = useState('')

  // Wait for typing to pause before searching.
  useEffect(() => {
    const t = setTimeout(() => {
      setQ(search.trim())
      setPage(1)
    }, 300)
    return () => clearTimeout(t)
  }, [search])

  // Each visit: remind staff which products have an enquiry waiting.
  useEffect(() => {
    let live = true
    fetch('/api/catalogue/enquiries')
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!live || !j) return
        for (const e of (j.enquiries ?? []) as { id: string; product: string | null; customer: string }[]) {
          toast(`${e.customer} enquired about ${e.product ?? 'a product'}`, { id: `enquiry-${e.id}`, duration: 8000 })
        }
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [])

  useEffect(() => {
    fetch('/api/catalogue/meta')
      .then(async (r) => {
        const json = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(json.error || 'Could not load the catalogue')
        setMeta(json as Meta)
      })
      .catch((e: Error) => setError(e.message))
  }, [])

  // The request for the current filters; "loading" means it has not finished yet.
  const requestKey = useMemo(() => {
    const params = new URLSearchParams({ page: String(page), inStock: inStock ? '1' : '0' })
    if (q) params.set('q', q)
    if (category) params.set('category', category)
    if (metal) params.set('metal', metal)
    if (purity) params.set('purity', purity)
    if (gender) params.set('gender', gender)
    if (sort !== 'newest') params.set('sort', sort)
    if (enquiries !== 'any') params.set('enquiries', enquiries)
    if (minWeight) params.set('minWeight', minWeight)
    if (maxWeight) params.set('maxWeight', maxWeight)
    return params.toString()
  }, [q, category, metal, purity, gender, inStock, page, sort, enquiries, minWeight, maxWeight])
  const [doneKey, setDoneKey] = useState<string | null>(null)
  const loading = doneKey !== requestKey

  useEffect(() => {
    const controller = new AbortController()
    fetch(`/api/catalogue?${requestKey}`, { signal: controller.signal })
      .then(async (r) => {
        const json = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(json.error || 'Could not load products')
        setData(json as CataloguePage)
        setError(null)
        setDoneKey(requestKey)
      })
      .catch((e: Error) => {
        if (e.name === 'AbortError') return
        setError(e.message)
        setDoneKey(requestKey)
      })
    return () => controller.abort()
  }, [requestKey])

  const pathById = useMemo(() => new Map((meta?.categories ?? []).map((c) => [c.id, c.path])), [meta])
  const purities = metal ? (meta?.facets.purities[metal] ?? []) : [...new Set(Object.values(meta?.facets.purities ?? {}).flat())]
  const totalPages = data?.total ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1
  const filtered = Boolean(q || category || metal || purity || gender || !inStock || sort !== 'newest' || enquiries !== 'any' || minWeight || maxWeight)

  function reset<T>(set: (v: T) => void) {
    return (v: T) => {
      set(v)
      setPage(1)
    }
  }

  function clearFilters() {
    setSearch('')
    setQ('')
    setCategory('')
    setMetal('')
    setPurity('')
    setGender('')
    setInStock(true)
    setSort('newest')
    setEnquiries('any')
    setMinWeight('')
    setMaxWeight('')
    setPage(1)
  }

  return (
    <div className="mx-auto w-full max-w-6xl space-y-5 p-4 sm:p-6">
      <div>
        <h1 className="flex items-center gap-2 text-xl font-semibold">
          <BookOpen className="size-5 text-primary" /> Catalogue
        </h1>
        <p className="text-sm text-muted-foreground">
          Products from your online store, read live. Open one to see all its photos and copy its details into a chat.
        </p>
      </div>

      <AutoAssignCard />

      <div className="space-y-3 rounded-xl border border-border bg-card p-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2 size-4 text-muted-foreground" />
          <Input
            className="pl-8"
            placeholder="Search by name, SKU or product code"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select className={SELECT_CLASS} value={category} onChange={(e) => reset(setCategory)(e.target.value)} aria-label="Category">
            <option value="">All categories</option>
            {(meta?.categories ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {'\u00A0\u00A0'.repeat(c.depth)}
                {c.name}
              </option>
            ))}
          </select>
          <select
            className={SELECT_CLASS}
            value={metal}
            onChange={(e) => {
              setMetal(e.target.value)
              setPurity('')
              setPage(1)
            }}
            aria-label="Metal"
          >
            <option value="">All metals</option>
            {(meta?.facets.metals ?? []).map((m) => (
              <option key={m} value={m}>{cap(m)}</option>
            ))}
          </select>
          <select className={SELECT_CLASS} value={purity} onChange={(e) => reset(setPurity)(e.target.value)} aria-label="Purity">
            <option value="">All purities</option>
            {purities.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
          <select className={SELECT_CLASS} value={gender} onChange={(e) => reset(setGender)(e.target.value)} aria-label="Gender">
            <option value="">Everyone</option>
            {(meta?.facets.genders ?? []).map((g) => (
              <option key={g} value={g}>{cap(g)}</option>
            ))}
          </select>
          <label className="flex items-center gap-1.5 text-sm">
            <input type="checkbox" checked={inStock} onChange={(e) => reset(setInStock)(e.target.checked)} className="size-4 accent-primary" />
            In stock only
          </label>
          <select className={SELECT_CLASS} value={enquiries} onChange={(e) => reset(setEnquiries)(e.target.value)} aria-label="Enquiries">
            <option value="any">Any enquiries</option>
            <option value="enquired">Enquired about</option>
            <option value="open">Open follow-up</option>
            <option value="week">Enquired this week</option>
            <option value="month">Enquired this month</option>
            <option value="never">Never enquired</option>
          </select>
          <select className={SELECT_CLASS} value={sort} onChange={(e) => reset(setSort)(e.target.value)} aria-label="Sort by">
            <option value="newest">Newest first</option>
            <option value="most">Most enquired</option>
            <option value="least">Least enquired</option>
            <option value="recent">Recently enquired</option>
            <option value="name">Name A–Z</option>
            <option value="weight_asc">Weight: low to high</option>
            <option value="weight_desc">Weight: high to low</option>
          </select>
          <div className="flex items-center gap-1 text-sm">
            <input
              type="number" min="0" step="0.1" inputMode="decimal" placeholder="Min g" aria-label="Minimum weight in grams"
              className={`${SELECT_CLASS} w-20`} value={minWeight} onChange={(e) => reset(setMinWeight)(e.target.value)}
            />
            <span className="text-muted-foreground">–</span>
            <input
              type="number" min="0" step="0.1" inputMode="decimal" placeholder="Max g" aria-label="Maximum weight in grams"
              className={`${SELECT_CLASS} w-20`} value={maxWeight} onChange={(e) => reset(setMaxWeight)(e.target.value)}
            />
          </div>
          {filtered && (
            <button className="ml-auto text-sm text-primary hover:underline" onClick={clearFilters}>
              Clear filters
            </button>
          )}
        </div>
      </div>

      {error ? (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-6 text-center text-sm text-destructive">
          {error}
        </div>
      ) : (
        <>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {loading && !data ? 'Loading…' : data?.total != null ? `${data.total.toLocaleString('en-IN')} product${data.total === 1 ? '' : 's'}` : ''}
          </p>

          {loading && !data ? (
            <div className="flex justify-center py-16 text-muted-foreground">
              <Loader2 className="size-5 animate-spin" />
            </div>
          ) : data && data.products.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border py-14 text-center text-sm text-muted-foreground">
              No products match your filters.
            </div>
          ) : (
            <div className={loading ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {data?.products.map((p) => (
                  <ProductCard key={p.id} product={p} categoryPath={p.category_id ? (pathById.get(p.category_id) ?? null) : null} onOpen={() => setOpen(p)} />
                ))}
              </div>

              {totalPages > 1 && (
                <div className="mt-5 flex items-center justify-center gap-3">
                  <Button variant="outline" size="sm" disabled={page <= 1 || loading} onClick={() => setPage((n) => n - 1)}>
                    <ChevronLeft className="size-4" /> Previous
                  </Button>
                  <span className="text-sm text-muted-foreground">
                    Page {page} of {totalPages}
                  </span>
                  <Button variant="outline" size="sm" disabled={page >= totalPages || loading} onClick={() => setPage((n) => n + 1)}>
                    Next <ChevronRight className="size-4" />
                  </Button>
                </div>
              )}
            </div>
          )}
        </>
      )}

      <ProductDialog
        key={open?.id ?? 'none'}
        product={open}
        categoryPath={open?.category_id ? (pathById.get(open.category_id) ?? null) : null}
        onClose={() => setOpen(null)}
      />
    </div>
  )
}
