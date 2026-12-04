import { NextResponse } from 'next/server'
import { getTelegramConfig } from '@/lib/telegram/config'
import { getLatestGoldRates, isGoldRatesConfigured } from '@/lib/whatsapp/external-gold-rates'

export const runtime = 'nodejs'

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ secret: string }> },
) {
  const { secret } = await params
  const config = getTelegramConfig()

  if (!config.webhookSecret || secret !== config.webhookSecret) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  if (!isGoldRatesConfigured()) {
    return NextResponse.json(
      {
        error: 'Gold rates API is not configured',
        hasGoldRatesSupabaseUrl: Boolean(process.env.GOLD_RATES_SUPABASE_URL?.trim()),
        hasGoldRatesSupabaseAnonKey: Boolean(process.env.GOLD_RATES_SUPABASE_ANON_KEY?.trim()),
        hasGoldRatesTenantId: Boolean(process.env.GOLD_RATES_TENANT_ID?.trim()),
      },
      { status: 503 },
    )
  }

  try {
    const rates = await getLatestGoldRates()
    return NextResponse.json({
      ok: true,
      rate22k: rates.rate22k,
      rateSilver: rates.rateSilver,
      all: rates.all,
    })
  } catch (error) {
    return NextResponse.json(
      {
        error:
        error instanceof Error
          ? error.message
          : 'Failed to load gold rates',
      },
      { status: 502 },
    )
  }
}
