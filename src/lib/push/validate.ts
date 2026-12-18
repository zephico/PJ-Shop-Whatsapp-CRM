export interface ParsedSubscription {
  endpoint: string
  p256dh: string
  auth: string
}

/** Checks the browser's PushSubscription JSON before it is stored. */
export function parseSubscription(body: unknown): ParsedSubscription | null {
  if (!body || typeof body !== 'object') return null
  const sub = (body as { subscription?: unknown }).subscription
  if (!sub || typeof sub !== 'object') return null
  const { endpoint, keys } = sub as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }
  if (typeof endpoint !== 'string' || endpoint.length > 2048) return null
  try {
    if (new URL(endpoint).protocol !== 'https:') return null
  } catch {
    return null
  }
  const p256dh = keys?.p256dh
  const auth = keys?.auth
  if (typeof p256dh !== 'string' || !p256dh || p256dh.length > 200) return null
  if (typeof auth !== 'string' || !auth || auth.length > 100) return null
  return { endpoint, p256dh, auth }
}
