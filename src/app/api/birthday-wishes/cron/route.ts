import { NextResponse } from 'next/server'
import { runBirthdayWishes } from '@/lib/birthday-wishes/runner'

export const runtime = 'nodejs'
export const maxDuration = 60

/**
 * Send today's birthday wishes.
 *
 * Called twice a day by Supabase pg_cron (scripts/schedule-cron.sql) with
 * the shared secret in `x-cron-secret`. A run only sends once the send time
 * in Settings has arrived, and skips customers already wished this year, so
 * the second run only retries what the first one failed or did not reach.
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

  const result = await runBirthdayWishes()
  return NextResponse.json(result, { status: result.error ? 500 : 200 })
}
