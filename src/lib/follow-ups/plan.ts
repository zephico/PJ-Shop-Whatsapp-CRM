/**
 * Follow-up rules that need no database: which tab a follow-up belongs
 * in, where a snooze lands, what the reminder says, and validation of
 * what the API receives. Pure functions, easy to test.
 */

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

export type FollowUpStatus = 'open' | 'done'
export type FollowUpBucket = 'overdue' | 'today' | 'upcoming' | 'done'

export interface FollowUpRow {
  id: string
  account_id: string
  contact_id: string
  conversation_id: string | null
  assigned_to: string | null
  created_by: string | null
  note: string | null
  due_at: string
  status: FollowUpStatus
  source: string
  reminded_at: string | null
  completed_at: string | null
  created_at: string
}

/** Start of the Indian calendar day that contains `ms`, as epoch ms. */
export function istDayStart(ms: number): number {
  const ist = ms + IST_OFFSET_MS
  return Math.floor(ist / DAY_MS) * DAY_MS - IST_OFFSET_MS
}

/** Which tab a follow-up shows in. A "day" is an Indian calendar day. */
export function followUpBucket(
  followUp: { status: FollowUpStatus; due_at: string },
  now: number = Date.now(),
): FollowUpBucket {
  if (followUp.status === 'done') return 'done'
  const due = Date.parse(followUp.due_at)
  if (due < now) return 'overdue'
  return due < istDayStart(now) + DAY_MS ? 'today' : 'upcoming'
}

export const SNOOZE_PRESETS = ['1h', 'tomorrow', '3d', '1w'] as const
export type SnoozePreset = (typeof SNOOZE_PRESETS)[number]

export function isSnoozePreset(value: unknown): value is SnoozePreset {
  return typeof value === 'string' && (SNOOZE_PRESETS as readonly string[]).includes(value)
}

/** New due time for a snooze. "tomorrow" is 10:00 AM IST the next day. */
export function snoozeTo(preset: SnoozePreset, now: number = Date.now()): string {
  switch (preset) {
    case '1h':
      return new Date(now + HOUR_MS).toISOString()
    case 'tomorrow':
      return new Date(istDayStart(now) + DAY_MS + 10 * HOUR_MS).toISOString()
    case '3d':
      return new Date(now + 3 * DAY_MS).toISOString()
    case '1w':
      return new Date(now + 7 * DAY_MS).toISOString()
  }
}

/** Due time of an automatic follow-up created now. */
export function autoDueAt(hours: number, now: number = Date.now()): string {
  return new Date(now + hours * HOUR_MS).toISOString()
}

export interface FollowUpPush {
  title: string
  body: string
  url: string
  tag: string
}

/** What the "it is due" push notification says. */
export function buildFollowUpPayload(args: {
  followUpId: string
  contactName: string | null | undefined
  contactPhone: string | null | undefined
  note: string | null | undefined
  assigned: boolean
}): FollowUpPush {
  const name = args.contactName?.trim()
  const phone = args.contactPhone?.replace(/\D/g, '')
  const who = name || (phone ? `+${phone}` : 'a customer')
  const note = (args.note ?? '').replace(/\s+/g, ' ').trim()
  const body = note ? (note.length > 120 ? `${note.slice(0, 119)}…` : note) : 'Open the follow-ups list.'
  return {
    title: args.assigned ? `Follow up with ${who}` : `Unassigned follow-up: ${who}`,
    body,
    url: '/follow-ups',
    tag: `follow-up-${args.followUpId}`,
  }
}

// ---- input validation ------------------------------------------

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const MAX_NOTE_LENGTH = 1000

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value)
}

function parseDue(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

export interface CreateInput {
  contact_id: string
  assigned_to: string | null
  due_at: string
  note: string | null
}

export function parseCreateInput(body: unknown): CreateInput | { error: string } {
  const b = (body ?? {}) as Record<string, unknown>
  if (!isUuid(b.contact_id)) return { error: 'contact_id is required' }
  const due = parseDue(b.due_at)
  if (!due) return { error: 'due_at must be a valid date and time' }
  let assigned: string | null = null
  if (b.assigned_to !== undefined && b.assigned_to !== null && b.assigned_to !== '') {
    if (!isUuid(b.assigned_to)) return { error: 'assigned_to is not valid' }
    assigned = b.assigned_to
  }
  const note = typeof b.note === 'string' ? b.note.trim().slice(0, MAX_NOTE_LENGTH) : ''
  return { contact_id: b.contact_id, assigned_to: assigned, due_at: due, note: note || null }
}

export type PatchInput =
  | { kind: 'done' }
  | { kind: 'reopen' }
  | { kind: 'snooze'; due_at: string }
  | { kind: 'edit'; changes: { note?: string | null; due_at?: string; assigned_to?: string | null } }

export function parsePatchInput(body: unknown, now: number = Date.now()): PatchInput | { error: string } {
  const b = (body ?? {}) as Record<string, unknown>
  if (b.action === 'done') return { kind: 'done' }
  if (b.action === 'reopen') return { kind: 'reopen' }
  if (b.action === 'snooze') {
    if (isSnoozePreset(b.preset)) return { kind: 'snooze', due_at: snoozeTo(b.preset, now) }
    const due = parseDue(b.due_at)
    return due ? { kind: 'snooze', due_at: due } : { error: 'Pick a snooze time' }
  }
  const changes: { note?: string | null; due_at?: string; assigned_to?: string | null } = {}
  if ('note' in b) {
    changes.note = typeof b.note === 'string' ? b.note.trim().slice(0, MAX_NOTE_LENGTH) || null : null
  }
  if ('due_at' in b) {
    const due = parseDue(b.due_at)
    if (!due) return { error: 'due_at must be a valid date and time' }
    changes.due_at = due
  }
  if ('assigned_to' in b) {
    if (b.assigned_to === null || b.assigned_to === '') changes.assigned_to = null
    else if (isUuid(b.assigned_to)) changes.assigned_to = b.assigned_to
    else return { error: 'assigned_to is not valid' }
  }
  if (Object.keys(changes).length === 0) return { error: 'Nothing to change' }
  return { kind: 'edit', changes }
}
