import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { isPushConfigured, sendPush } from '@/lib/push/send'

export const runtime = 'nodejs'

/** POST: send a test notification to the signed-in user's own devices. */
export async function POST() {
  try {
    const { userId, accountId } = await getCurrentAccount()
    if (!isPushConfigured()) {
      return NextResponse.json(
        { error: 'Push notifications are not set up on the server yet (VAPID keys missing).' },
        { status: 503 },
      )
    }
    const result = await sendPush({
      accountId,
      userId,
      payload: {
        title: 'WACRM test notification',
        body: 'Notifications are working on this device.',
        url: '/inbox',
        tag: 'test',
      },
    })
    if (result.sent === 0 && result.removed === 0 && result.failed === 0) {
      return NextResponse.json({ ...result, error: 'No device is registered yet.' }, { status: 404 })
    }
    return NextResponse.json(result)
  } catch (err) {
    return toErrorResponse(err)
  }
}
