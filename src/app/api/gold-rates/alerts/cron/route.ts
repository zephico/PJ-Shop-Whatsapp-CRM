import { NextResponse } from 'next/server'
import { runGoldRateAlerts } from '@/lib/gold-alerts/runner'

export const runtime = 'nodejs'
export const maxDuration = 60

/**
 * Send due gold / silver rate alerts (requirements doc #08).
 *
 * Called every 15 minutes by Supabase pg_cron (scripts/schedule-cron.sql)
 * with the shared secret in `x-cron-secret`. Each run sends to
 * subscribers who are due and not yet alerted today (IST), so a run
 * cut short is finished by the next one.
 */
export async function GET(request: Request) {
  // Static env access so Next.js inlines the values at build time
  // (Amplify does not pass env vars to the SSR runtime).
  const expected = process.env.CRON_SECRET?.trim() || process.env.AUTOMATION_CRON_SECRET?.trim()
  if (!expected) {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  }
  if (request.headers.get('x-cron-secret') !== expected) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const result = await runGoldRateAlerts()
  return NextResponse.json(result, { status: result.error ? 500 : 200 })
}
