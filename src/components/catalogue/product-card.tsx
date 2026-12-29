'use client'

import { useState } from 'react'
import { ImageOff, MessageCircleQuestion } from 'lucide-react'
import { cn } from '@/lib/utils'
import { formatMaking, formatMetal, formatPrice, formatStock, formatWeight } from '@/lib/catalogue/plan'
import type { CatalogueProduct } from '@/lib/catalogue/storefront'

export function ProductPhoto({ src, alt, className }: { src: string | undefined; alt: string; className?: string }) {
  if (!src) {
    return (
      <div className={cn('flex items-center justify-center bg-muted text-muted-foreground', className)}>
        <ImageOff className="size-6" aria-label="No photo" />
      </div>
    )
  }
  return (
    // Plain <img>: the photos live in the storefront's public bucket, not on our domain.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} loading="lazy" className={cn('bg-muted object-cover', className)} />
  )
}

const DAY_MS = 24 * 60 * 60 * 1000

export function EnquiryBadge({ stat }: { stat: CatalogueProduct['enquiry'] }) {
  const [now] = useState(() => Date.now())
  if (!stat || stat.total <= 0) return null
  const fresh = now - Date.parse(stat.last_at) < DAY_MS
  return (
    <div className="absolute left-2 top-2 flex flex-wrap gap-1">
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500 px-2 py-0.5 text-[11px] font-medium text-white shadow">
        <MessageCircleQuestion className="size-3" />
        {stat.total} {stat.total === 1 ? 'enquiry' : 'enquiries'}
      </span>
      {fresh && <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[11px] font-medium text-white shadow">New</span>}
      {stat.open > 0 && <span className="rounded-full bg-rose-600 px-2 py-0.5 text-[11px] font-medium text-white shadow">Open</span>}
    </div>
  )
}

export function ProductCard({
  product,
  categoryPath,
  onOpen,
}: {
  product: CatalogueProduct
  categoryPath: string | null
  onOpen: () => void
}) {
  const making = formatMaking(product)
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group flex flex-col overflow-hidden rounded-xl border border-border bg-card text-left transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
    >
      <div className="relative">
        <ProductPhoto src={product.images[0]} alt={product.name} className="aspect-square w-full" />
        <EnquiryBadge stat={product.enquiry} />
      </div>
      <div className="flex flex-1 flex-col gap-1 p-3">
        <h3 className="line-clamp-2 text-sm font-medium">{product.name}</h3>
        {categoryPath && <p className="truncate text-xs text-muted-foreground">{categoryPath}</p>}
        <p className="text-xs text-muted-foreground">
          {[formatMetal(product), formatWeight(product)].filter(Boolean).join(' · ')}
        </p>
        <div className="mt-auto flex flex-wrap items-center justify-between gap-x-2 pt-1.5 text-xs">
          <span className="font-medium">{formatPrice(product)}</span>
          <span className={cn(product.in_stock ? 'text-emerald-500' : 'text-destructive')}>{formatStock(product)}</span>
        </div>
        <div className="flex items-center justify-between text-[11px] text-muted-foreground">
          <span className="truncate">{product.sku}</span>
          {making && <span className="shrink-0">Making {making}</span>}
        </div>
      </div>
    </button>
  )
}
