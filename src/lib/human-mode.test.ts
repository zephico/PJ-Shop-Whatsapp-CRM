import { describe, it, expect } from 'vitest'
import {
  HUMAN_MODE_DURATION_MS,
  formatHumanModeRemaining,
  humanModeExpiry,
  isHumanModeActive,
} from './human-mode'

describe('human mode', () => {
  const now = Date.parse('2026-01-01T10:00:00Z')

  it('is inactive for null, undefined, garbage and past timestamps', () => {
    expect(isHumanModeActive(null, now)).toBe(false)
    expect(isHumanModeActive(undefined, now)).toBe(false)
    expect(isHumanModeActive('nope', now)).toBe(false)
    expect(isHumanModeActive('2026-01-01T09:59:59Z', now)).toBe(false)
    expect(isHumanModeActive('2026-01-01T10:00:00Z', now)).toBe(false)
  })

  it('is active for a future timestamp', () => {
    expect(isHumanModeActive('2026-01-01T10:00:01Z', now)).toBe(true)
  })

  it('expires two hours out', () => {
    expect(Date.parse(humanModeExpiry(now)) - now).toBe(HUMAN_MODE_DURATION_MS)
    expect(HUMAN_MODE_DURATION_MS).toBe(7_200_000)
  })

  it('formats remaining time', () => {
    expect(formatHumanModeRemaining(humanModeExpiry(now), now)).toBe('2h 0m')
    expect(formatHumanModeRemaining('2026-01-01T10:35:00Z', now)).toBe('35m')
    expect(formatHumanModeRemaining('2026-01-01T10:00:10Z', now)).toBe('<1m')
    expect(formatHumanModeRemaining(null, now)).toBe('')
  })
})
