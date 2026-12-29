'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { Copy } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import {
  buildCopyText,
  formatMaking,
  formatMetal,
  formatPrice,
  formatStock,
  formatWeight,
} from '@/lib/catalogue/plan'
import type { CatalogueProduct } from '@/lib/catalogue/storefront'
import { ProductPhoto } from './product-card'

function Row({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null
  return (
    <div className="flex justify-between gap-4 border-b border-border/60 py-1.5 text-sm last:border-0">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right">{value}</span>
    </div>
  )
}

interface EnquiryRow {
  id: string
  created_at: string
  conversation_id: string | null
  customer: string
  assigned_to: string | null
  open: boolean
}

function EnquiryList({ productId }: { productId: string }) {
  const [rows, setRows] = useState<EnquiryRow[] | null>(null)
  useEffect(() => {
    let live = true
    fetch(`/api/catalogue/enquiries?product=${encodeURIComponent(productId)}`)
      .then((r) => r.json())
      .then((j) => live && setRows((j.enquiries ?? []) as EnquiryRow[]))
      .catch(() => live && setRows([]))
    return () => {
      live = false
    }
  }, [productId])
  if (!rows || rows.length === 0) return null
  return (
    <div className="mt-4 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3">
      <p className="mb-1.5 text-sm font-medium">Enquiries ({rows.length})</p>
      <ul className="max-h-40 space-y-1 overflow-y-auto text-xs">
        {rows.map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate">
              {r.conversation_id ? (
                <Link href={`/inbox?c=${r.conversation_id}`} className="text-primary hover:underline">{r.customer}</Link>
              ) : (
                r.customer
              )}
              <span className="text-muted-foreground"> · {new Date(r.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</span>
            </span>
            <span className="shrink-0 text-muted-foreground">
              {r.assigned_to ?? 'Unassigned'}{r.open ? ' · open' : ''}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

const money = (v: number | null) =>
  v && v > 0 ? `₹${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })}` : null

export function ProductDialog({
  product,
  categoryPath,
  onClose,
}: {
  product: CatalogueProduct | null
  categoryPath: string | null
  onClose: () => void
}) {
  // The parent re-mounts this per product (key), so the photo index starts at 0.
  const [active, setActive] = useState(0)

  async function copy() {
    if (!product) return
    try {
      await navigator.clipboard.writeText(buildCopyText(product, categoryPath, product.images[0] ?? null))
      toast.success('Details copied')
    } catch {
      toast.error('Could not copy. Select the text manually.')
    }
  }

  return (
    <Dialog open={Boolean(product)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        {product && (
          <>
            <DialogHeader>
              <DialogTitle>{product.name}</DialogTitle>
              <DialogDescription>{categoryPath ?? 'Uncategorised'}</DialogDescription>
            </DialogHeader>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <ProductPhoto src={product.images[active]} alt={product.name} className="aspect-square w-full rounded-lg" />
                {product.images.length > 1 && (
                  <div className="flex flex-wrap gap-1.5">
                    {product.images.map((url, i) => (
                      <button
                        key={url}
                        type="button"
                        onClick={() => setActive(i)}
                        aria-label={`Photo ${i + 1}`}
                        className={cn('overflow-hidden rounded-md border-2', i === active ? 'border-primary' : 'border-transparent')}
                      >
                        <ProductPhoto src={url} alt="" className="size-12" />
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <Row label="Price" value={formatPrice(product)} />
                <Row label="SKU" value={product.sku} />
                <Row label="Product code" value={product.product_code} />
                <Row label="Metal" value={formatMetal(product)} />
                <Row label="Weight" value={formatWeight(product)} />
                <Row label="Gross weight" value={product.gross_weight ? `${product.gross_weight} g` : null} />
                <Row label="Making charge" value={formatMaking(product)} />
                <Row label="Stone charge" value={money(product.stone_charge)} />
                <Row label="Diamond charge" value={money(product.diamond_charge)} />
                <Row label="For" value={product.gender ? product.gender.charAt(0).toUpperCase() + product.gender.slice(1) : null} />
                <Row label="Stock" value={formatStock(product)} />
                <EnquiryList productId={product.id} />
                <Button className="mt-4 w-full" onClick={copy}>
                  <Copy className="size-4" /> Copy details
                </Button>
              </div>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
