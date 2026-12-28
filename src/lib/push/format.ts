/**
 * What a web push notification says when a customer messages the shop.
 * Pure functions, so the wording is easy to test.
 */

export interface PushPayload {
  title: string
  body: string
  /** App path opened when the notification is tapped. */
  url: string
  /** Notifications with the same tag replace each other (one per chat). */
  tag: string
}

const MAX_PREVIEW = 120

const MEDIA_LABELS: Record<string, string> = {
  image: '📷 Photo',
  video: '🎥 Video',
  audio: '🎤 Voice message',
  document: '📄 Document',
  location: '📍 Location',
}

/** Short preview of a customer message. */
export function previewForPush(
  contentType: string | null | undefined,
  contentText: string | null | undefined,
): string {
  const text = (contentText ?? '').replace(/\s+/g, ' ').trim()
  const media = contentType ? MEDIA_LABELS[contentType] : undefined
  if (media) return text && !text.startsWith('[') ? `${media}: ${truncate(text)}` : media
  // "[Interactive reply]", "[Unsupported message type: ...]" and similar.
  if (text.startsWith('[') && text.endsWith(']')) return 'Sent a reply'
  return text ? truncate(text) : 'New message'
}

function truncate(text: string): string {
  return text.length > MAX_PREVIEW ? `${text.slice(0, MAX_PREVIEW - 1)}…` : text
}

export function buildPushPayload(args: {
  contactName: string | null | undefined
  contactPhone: string | null | undefined
  contentType: string | null | undefined
  contentText: string | null | undefined
  conversationId: string
}): PushPayload {
  const name = args.contactName?.trim()
  const phone = args.contactPhone?.replace(/\D/g, '')
  return {
    title: name || (phone ? `+${phone}` : 'New WhatsApp message'),
    body: previewForPush(args.contentType, args.contentText),
    url: `/inbox?c=${encodeURIComponent(args.conversationId)}`,
    tag: `conv-${args.conversationId}`,
  }
}

/** The notification a staff member gets when a chat is assigned to them. */
export function buildAssignmentPayload(args: {
  assignerName: string | null | undefined
  contactName: string | null | undefined
  contactPhone: string | null | undefined
  conversationId: string
}): PushPayload {
  const phone = args.contactPhone?.replace(/\D/g, '')
  const customer = args.contactName?.trim() || (phone ? `+${phone}` : 'a customer')
  const assigner = args.assignerName?.trim() || 'A teammate'
  return {
    title: 'Chat assigned to you',
    body: `${assigner} assigned you the chat with ${customer}`,
    url: `/inbox?c=${encodeURIComponent(args.conversationId)}`,
    tag: `assign-${args.conversationId}`,
  }
}
