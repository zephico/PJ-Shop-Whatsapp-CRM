export interface MetalRateRow {
  metal: 'gold' | 'silver' | string
  purity_label: string
  rate_per_gram: number
  gst_percent: number
  updated_at: string
}

export interface LatestGoldRates {
  rate22k: MetalRateRow | null
  rateSilver: MetalRateRow | null
  all: MetalRateRow[]
}

const CACHE_TTL_MS = 60_000

let cache: { expiresAt: number; rates: LatestGoldRates } | null = null

function readConfig() {
  const url = process.env.GOLD_RATES_SUPABASE_URL?.trim().replace(/\/+$/, '')
  const anonKey = process.env.GOLD_RATES_SUPABASE_ANON_KEY?.trim()
  const tenantId = process.env.GOLD_RATES_TENANT_ID?.trim()

  const missing = [
    !url && 'GOLD_RATES_SUPABASE_URL',
    !anonKey && 'GOLD_RATES_SUPABASE_ANON_KEY',
    !tenantId && 'GOLD_RATES_TENANT_ID',
  ].filter(Boolean)

  if (missing.length > 0) {
    throw new Error(
      `${missing.join(', ')} not set on the server. ` +
        'Add them in Amplify → Environment variables (exact names), then redeploy.',
    )
  }

  return { url: url!, anonKey: anonKey!, tenantId: tenantId! }
}

export function isGoldRatesConfigured() {
  return Boolean(
    process.env.GOLD_RATES_SUPABASE_URL?.trim() &&
      process.env.GOLD_RATES_SUPABASE_ANON_KEY?.trim() &&
      process.env.GOLD_RATES_TENANT_ID?.trim(),
  )
}

export async function getLatestGoldRates(): Promise<LatestGoldRates> {
  if (cache && cache.expiresAt > Date.now()) return cache.rates

  const { url, anonKey, tenantId } = readConfig()

  const endpoint = new URL(`${url}/rest/v1/storefront_metal_rates`)
  endpoint.searchParams.set('tenant_id', `eq.${tenantId}`)
  endpoint.searchParams.set('select', 'metal,purity_label,rate_per_gram,gst_percent,updated_at')

  const response = await fetch(endpoint, {
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${anonKey}`,
      Accept: 'application/json',
    },
    cache: 'no-store',
    signal: AbortSignal.timeout(5_000),
  })

  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new Error(
      `Failed to load external gold rates: HTTP ${response.status} ${body.slice(0, 200)}`,
    )
  }

  const rows = (await response.json()) as MetalRateRow[]
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error('Failed to load external gold rates: no rows returned (check tenant_id / RLS)')
  }

  const all = rows.map((row) => ({
    ...row,
    rate_per_gram: Number(row.rate_per_gram),
    gst_percent: Number(row.gst_percent),
  }))

  const find = (metal: string, purity: string) =>
    all.find((row) => row.metal === metal && row.purity_label === purity) ?? null

  const rates: LatestGoldRates = {
    rate22k: find('gold', '22K'),
    rateSilver: find('silver', '999'),
    all,
  }

  cache = { expiresAt: Date.now() + CACHE_TTL_MS, rates }
  return rates
}
