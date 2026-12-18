import * as webpush from 'web-push'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { getVapidConfig } from './config'
import type { PushPayload } from './format'

export interface PushResult {
  sent: number
  failed: number
  /** Dead addresses (phone uninstalled / permission revoked) that were deleted. */
  removed: number
}

const MAX_DEVICES_PER_SEND = 200
const SEND_TIMEOUT_MS = 8000

let configuredFor: string | null = null

function ensureConfigured(): boolean {
  const config = getVapidConfig()
  if (!config) return false
  const key = `${config.publicKey}|${config.subject}`
  if (configuredFor !== key) {
    webpush.setVapidDetails(config.subject, config.publicKey, config.privateKey)
    configuredFor = key
  }
  return true
}

export function isPushConfigured(): boolean {
  return getVapidConfig() !== null
}

/**
 * Send a notification to every device of an account (or only one
 * member's devices). Addresses the push service reports as gone
 * (404 / 410) are deleted. Never throws.
 */
export async function sendPush(args: {
  accountId: string
  userId?: string
  payload: PushPayload
}): Promise<PushResult> {
  const result: PushResult = { sent: 0, failed: 0, removed: 0 }
  if (!ensureConfigured()) return result

  const db = supabaseAdmin()
  let query = db
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth')
    .eq('account_id', args.accountId)
  if (args.userId) query = query.eq('user_id', args.userId)
  const { data, error } = await query.limit(MAX_DEVICES_PER_SEND)
  if (error) {
    console.error('[push] could not load subscriptions:', error.message)
    return result
  }

  const body = JSON.stringify(args.payload)
  const deadIds: string[] = []

  await Promise.all(
    ((data ?? []) as { id: string; endpoint: string; p256dh: string; auth: string }[]).map(async (sub) => {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          body,
          { TTL: 60 * 60, urgency: 'high', timeout: SEND_TIMEOUT_MS },
        )
        result.sent++
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode
        if (status === 404 || status === 410) {
          deadIds.push(sub.id)
        } else {
          result.failed++
          console.error('[push] send failed:', { status, host: safeHost(sub.endpoint) })
        }
      }
    }),
  )

  if (deadIds.length > 0) {
    const { error: delError } = await db.from('push_subscriptions').delete().in('id', deadIds)
    if (delError) console.error('[push] could not remove dead subscriptions:', delError.message)
    else result.removed = deadIds.length
  }
  return result
}

function safeHost(endpoint: string): string {
  try {
    return new URL(endpoint).host
  } catch {
    return 'invalid'
  }
}
