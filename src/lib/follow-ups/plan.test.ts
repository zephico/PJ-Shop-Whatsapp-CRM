import { describe, expect, it } from 'vitest'
import {
  autoDueAt,
  buildFollowUpPayload,
  followUpBucket,
  parseCreateInput,
  parsePatchInput,
  snoozeTo,
} from './plan'

// 2026-12-28 12:00 IST = 06:30 UTC
const NOW = Date.parse('2026-12-28T06:30:00Z')
const open = (due_at: string) => ({ status: 'open' as const, due_at })

describe('followUpBucket', () => {
  it('puts past-due open follow-ups in overdue', () => {
    expect(followUpBucket(open('2026-12-28T05:00:00Z'), NOW)).toBe('overdue')
  })
  it('puts later today (IST) in today', () => {
    expect(followUpBucket(open('2026-12-28T10:00:00Z'), NOW)).toBe('today')
  })
  it('treats 23:59 IST as today and 00:00 IST tomorrow as upcoming', () => {
    expect(followUpBucket(open('2026-12-28T18:29:00Z'), NOW)).toBe('today')
    expect(followUpBucket(open('2026-12-28T18:30:00Z'), NOW)).toBe('upcoming')
  })
  it('puts done follow-ups in done, however old', () => {
    expect(followUpBucket({ status: 'done', due_at: '2026-01-01T00:00:00Z' }, NOW)).toBe('done')
  })
})

describe('snoozeTo', () => {
  it('1h adds an hour', () => {
    expect(snoozeTo('1h', NOW)).toBe('2026-12-28T07:30:00.000Z')
  })
  it('tomorrow is 10:00 AM IST the next day', () => {
    expect(snoozeTo('tomorrow', NOW)).toBe('2026-12-29T04:30:00.000Z')
  })
  it('3d and 1w add whole days', () => {
    expect(snoozeTo('3d', NOW)).toBe('2026-12-31T06:30:00.000Z')
    expect(snoozeTo('1w', NOW)).toBe('2027-01-04T06:30:00.000Z')
  })
})

describe('autoDueAt', () => {
  it('adds the configured hours', () => {
    expect(autoDueAt(24, NOW)).toBe('2026-12-29T06:30:00.000Z')
  })
})

describe('buildFollowUpPayload', () => {
  it('names the customer and carries the note', () => {
    const p = buildFollowUpPayload({
      followUpId: 'f1', contactName: 'Asha', contactPhone: '919900000001', note: 'Show bridal sets', assigned: true,
    })
    expect(p).toMatchObject({ title: 'Follow up with Asha', body: 'Show bridal sets', url: '/follow-ups', tag: 'follow-up-f1' })
  })
  it('falls back to the phone and flags unassigned ones', () => {
    const p = buildFollowUpPayload({
      followUpId: 'f2', contactName: null, contactPhone: '+91 99000 00001', note: null, assigned: false,
    })
    expect(p.title).toBe('Unassigned follow-up: +919900000001')
    expect(p.body).toBe('Open the follow-ups list.')
  })
})

const ID = '11111111-1111-4111-8111-111111111111'

describe('parseCreateInput', () => {
  it('accepts a valid body and trims the note', () => {
    expect(parseCreateInput({ contact_id: ID, due_at: '2026-12-30T10:00:00Z', note: '  call  ' })).toEqual({
      contact_id: ID, assigned_to: null, due_at: '2026-12-30T10:00:00.000Z', note: 'call',
    })
  })
  it('rejects a missing contact, a bad date and a bad assignee', () => {
    expect(parseCreateInput({ due_at: '2026-12-30T10:00:00Z' })).toHaveProperty('error')
    expect(parseCreateInput({ contact_id: ID, due_at: 'soon' })).toHaveProperty('error')
    expect(parseCreateInput({ contact_id: ID, due_at: '2026-12-30T10:00:00Z', assigned_to: 'x' })).toHaveProperty('error')
  })
})

describe('parsePatchInput', () => {
  it('understands done, reopen and snooze presets', () => {
    expect(parsePatchInput({ action: 'done' })).toEqual({ kind: 'done' })
    expect(parsePatchInput({ action: 'reopen' })).toEqual({ kind: 'reopen' })
    expect(parsePatchInput({ action: 'snooze', preset: '1h' }, NOW)).toEqual({ kind: 'snooze', due_at: '2026-12-28T07:30:00.000Z' })
  })
  it('rejects a snooze with no time and an empty edit', () => {
    expect(parsePatchInput({ action: 'snooze' })).toHaveProperty('error')
    expect(parsePatchInput({})).toHaveProperty('error')
  })
  it('allows unassigning and editing the note', () => {
    expect(parsePatchInput({ assigned_to: null, note: 'x' })).toEqual({
      kind: 'edit', changes: { assigned_to: null, note: 'x' },
    })
  })
})
