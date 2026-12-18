/**
 * A customer who sends the same message twice in a row is repeating
 * themselves, so the bot answers the first one only. The repeat is still
 * saved and shown in the inbox; only the bot's reply is skipped.
 */

/** How long the previous message counts as "just sent". */
export const REPEAT_WINDOW_MS = 10 * 60 * 1000

export interface RepeatCandidate {
  /** messages.content_type: only text and interactive taps are compared. */
  contentType: string | null | undefined
  text: string | null | undefined
  /** Id of the button / list row that was tapped, when it was a tap. */
  replyId: string | null | undefined
  /** When the customer sent it (epoch ms). */
  at: number
}

/** "Hi", "hi " and "HI  " are the same message. */
function normalise(text: string | null | undefined): string {
  return (text ?? '').toLowerCase().replace(/\s+/g, ' ').trim()
}

/** Placeholders such as "[Interactive reply]" or "[Unsupported message type: reaction]". */
function isPlaceholder(text: string): boolean {
  return text.startsWith('[') && text.endsWith(']')
}

function comparable(m: RepeatCandidate): boolean {
  return m.contentType === 'text' || m.contentType === 'interactive'
}

/**
 * True when `current` is the same message as `previous` (the customer's
 * message before it) and it arrived within the window. Photos, documents
 * and other media never count as repeats.
 */
export function isRepeatOfPrevious(
  current: RepeatCandidate,
  previous: RepeatCandidate | null | undefined,
  windowMs: number = REPEAT_WINDOW_MS,
): boolean {
  if (!previous || !comparable(current) || !comparable(previous)) return false

  const gap = current.at - previous.at
  if (!Number.isFinite(gap) || gap < 0 || gap > windowMs) return false

  // Button or list taps: the same option tapped again.
  if (current.replyId || previous.replyId) {
    return Boolean(current.replyId) && current.replyId === previous.replyId
  }

  const a = normalise(current.text)
  const b = normalise(previous.text)
  return a !== '' && a === b && !isPlaceholder(a)
}
