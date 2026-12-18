/**
 * VAPID keys identify this server to the browsers' push services.
 * Generate a pair once with `npx web-push generate-vapid-keys`.
 *
 *   NEXT_PUBLIC_VAPID_PUBLIC_KEY  public key (also used in the browser)
 *   VAPID_PRIVATE_KEY             private key, server only
 *   VAPID_SUBJECT                 mailto:you@example.com or the site URL
 *                                 (defaults to NEXT_PUBLIC_SITE_URL)
 *
 * Static `process.env.X` access on purpose: Next.js inlines these at
 * build time (Amplify does not pass env vars to the SSR runtime).
 */
export interface VapidConfig {
  publicKey: string
  privateKey: string
  subject: string
}

export function getVapidConfig(): VapidConfig | null {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim()
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim()
  const subject = process.env.VAPID_SUBJECT?.trim() || process.env.NEXT_PUBLIC_SITE_URL?.trim()
  if (!publicKey || !privateKey || !subject) return null
  return { publicKey, privateKey, subject }
}
