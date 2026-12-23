/** Where the Occasions page leaves the chosen customers for the new-broadcast page. */
export const BROADCAST_PREFILL_KEY = 'wacrm:broadcast-prefill'

export interface PrefillContact {
  phone: string
  name?: string
}

/** The customers picked on the Occasions page, if the page was opened from there. */
export function readBroadcastPrefill(): PrefillContact[] | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.sessionStorage.getItem(BROADCAST_PREFILL_KEY)
    if (!raw) return null
    const { csvContacts } = JSON.parse(raw) as { csvContacts?: PrefillContact[] }
    return Array.isArray(csvContacts) && csvContacts.length > 0 ? csvContacts : null
  } catch {
    return null
  }
}

export function clearBroadcastPrefill(): void {
  if (typeof window !== 'undefined') window.sessionStorage.removeItem(BROADCAST_PREFILL_KEY)
}
