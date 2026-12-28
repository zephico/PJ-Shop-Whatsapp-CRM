import { NextResponse } from 'next/server'
import { runFollowUps } from '@/lib/follow-ups/runner'

export const runtime = 'nodejs'
export const maxDuration = 60

/**
 * Create automatic follow-ups and push the reminders that have fallen due.
 * Called every 5 minutes by pg_cron (scripts/schedule-cron.sql) with the
 * shared secret in `x-cron-secret`.
 */
export async function GET(request: Request) {
  // Static env access so Next.js inlines the values at build time
  // (Amplify does not pass env vars to the SSR runtime).
  const expected = process.env.CRON_SECRET?.trim() || process.env.AUTOMATION_CRON_SECRET?.trim()
  if (!expected) return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  if (request.headers.get('x-cron-secret') !== expected) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const result = await runFollowUps()
  return NextResponse.json(result, { status: result.error ? 500 : 200 })
}
