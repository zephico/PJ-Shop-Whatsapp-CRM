import { describe, expect, it } from 'vitest'
import { isRepeatOfPrevious, REPEAT_WINDOW_MS, type RepeatCandidate } from './repeat-message'

const T0 = Date.parse('2026-12-18T10:00:00Z')
const text = (t: string, at = T0): RepeatCandidate => ({ contentType: 'text', text: t, replyId: null, at })
const tap = (id: string, at = T0): RepeatCandidate => ({ contentType: 'interactive', text: id, replyId: id, at })

describe('isRepeatOfPrevious', () => {
  it('flags the same text sent again', () => {
    expect(isRepeatOfPrevious(text('hi', T0 + 5_000), text('hi'))).toBe(true)
  })

  it('ignores capital letters and extra spaces', () => {
    expect(isRepeatOfPrevious(text('  HI   there ', T0 + 1000), text('hi there'))).toBe(true)
  })

  it('does not flag different text', () => {
    expect(isRepeatOfPrevious(text('hello', T0 + 1000), text('hi'))).toBe(false)
  })

  it('counts up to 10 minutes, not beyond', () => {
    expect(isRepeatOfPrevious(text('hi', T0 + REPEAT_WINDOW_MS), text('hi'))).toBe(true)
    expect(isRepeatOfPrevious(text('hi', T0 + REPEAT_WINDOW_MS + 1), text('hi'))).toBe(false)
  })

  it('does not flag when there is no previous message', () => {
    expect(isRepeatOfPrevious(text('hi'), null)).toBe(false)
    expect(isRepeatOfPrevious(text('hi'), undefined)).toBe(false)
  })

  it('flags the same button tapped again, but not a different one', () => {
    expect(isRepeatOfPrevious(tap('MENU_GOLD_RATE', T0 + 3000), tap('MENU_GOLD_RATE'))).toBe(true)
    expect(isRepeatOfPrevious(tap('MENU_BROWSE_JEWELLERY', T0 + 3000), tap('MENU_GOLD_RATE'))).toBe(false)
  })

  it('does not treat a tap and typed text as the same', () => {
    expect(isRepeatOfPrevious(text('Today\'s Rate', T0 + 1000), tap('MENU_GOLD_RATE'))).toBe(false)
    expect(isRepeatOfPrevious(tap('MENU_GOLD_RATE', T0 + 1000), text('MENU_GOLD_RATE'))).toBe(false)
  })

  it('never flags media or empty messages', () => {
    const photo = (at: number): RepeatCandidate => ({ contentType: 'image', text: 'ring', replyId: null, at })
    expect(isRepeatOfPrevious(photo(T0 + 1000), photo(T0))).toBe(false)
    expect(isRepeatOfPrevious(text('', T0 + 1000), text(''))).toBe(false)
    expect(isRepeatOfPrevious(text('[Interactive reply]', T0 + 1000), text('[Interactive reply]'))).toBe(false)
  })

  it('does not flag a message that appears to come before the previous one', () => {
    expect(isRepeatOfPrevious(text('hi', T0 - 1000), text('hi'))).toBe(false)
  })
})
