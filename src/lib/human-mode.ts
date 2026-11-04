/**
 * Human mode: while a conversation's `human_mode_until` is in the
 * future, automated responders (Phase 1 menu, flows, content-triggered
 * automations) stay silent so an agent can chat freely.
 */

export const HUMAN_MODE_DURATION_MS = 2 * 60 * 60 * 1000

export function isHumanModeActive(
  until: string | null | undefined,
  now: number = Date.now(),
): boolean {
  if (!until) return false
  const ts = Date.parse(until)
  return Number.isFinite(ts) && ts > now
}

export function humanModeExpiry(now: number = Date.now()): string {
  return new Date(now + HUMAN_MODE_DURATION_MS).toISOString()
}

/** "1h 40m", "35m", or "<1m" until `until`; empty string when inactive. */
export function formatHumanModeRemaining(
  until: string | null | undefined,
  now: number = Date.now(),
): string {
  if (!isHumanModeActive(until, now)) return ''
  const mins = Math.ceil((Date.parse(until as string) - now) / 60_000)
  if (mins < 1) return '<1m'
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return h > 0 ? `${h}h ${m}m` : `${m}m`
}
