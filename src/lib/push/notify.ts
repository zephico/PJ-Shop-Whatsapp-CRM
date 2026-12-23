import { buildAssignmentPayload, buildPushPayload } from './format'
import type { PushPayload } from './format'
import { isPushConfigured, sendPush } from './send'

/** The webhook never waits longer than this for the push services. */
const NOTIFY_BUDGET_MS = 4000

/**
 * Tell the account's team about a new customer message, as a push
 * notification on their phones. Never throws and never holds up the
 * WhatsApp webhook for long.
 */
export async function notifyPushIncomingMessage(args: {
  accountId: string
  conversationId: string
  contactName: string | null
  contactPhone: string | null
  contentType: string
  contentText: string | null
}): Promise<void> {
  if (!isPushConfigured()) return
  await sendWithinBudget({ accountId: args.accountId }, buildPushPayload(args))
}

/**
 * Tell one staff member that a chat was assigned to them. Goes only to
 * that person's own devices, never to the rest of the team. Never throws.
 */
export async function notifyPushAssignment(args: {
  accountId: string
  assigneeUserId: string
  assignerName: string | null
  conversationId: string
  contactName: string | null
  contactPhone: string | null
}): Promise<void> {
  if (!isPushConfigured()) return
  await sendWithinBudget(
    { accountId: args.accountId, userId: args.assigneeUserId },
    buildAssignmentPayload(args),
  )
}

async function sendWithinBudget(
  target: { accountId: string; userId?: string },
  payload: PushPayload,
): Promise<void> {
  try {
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      sendPush({ ...target, payload }),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, NOTIFY_BUDGET_MS)
      }),
    ])
    if (timer) clearTimeout(timer)
  } catch (error) {
    console.error('[push] notification failed:', error instanceof Error ? error.message : error)
  }
}
