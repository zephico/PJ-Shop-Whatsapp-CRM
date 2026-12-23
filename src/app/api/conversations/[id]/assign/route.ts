import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { notifyPushAssignment } from '@/lib/push/notify'

export const runtime = 'nodejs'

/**
 * PATCH /api/conversations/:id/assign { agent_id: string | null }
 *
 * Assigns the chat to a teammate (or unassigns it with null) and, when it
 * goes to someone else, sends that person a push notification on their own
 * devices. Nobody else on the team is notified.
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const { supabase, userId, accountId } = await getCurrentAccount()

    const body = (await request.json().catch(() => null)) as { agent_id?: unknown } | null
    const agentId = body?.agent_id
    if (agentId !== null && typeof agentId !== 'string') {
      return NextResponse.json({ error: 'agent_id must be a user id or null' }, { status: 400 })
    }

    const { data: conversation } = await supabase
      .from('conversations')
      .select('id, assigned_agent_id, contact:contacts!conversations_contact_id_fkey(name, phone)')
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle()
    if (!conversation) {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })
    }

    // The assignee must be a member of this same account.
    if (agentId) {
      const { data: member } = await supabase
        .from('profiles')
        .select('user_id')
        .eq('user_id', agentId)
        .eq('account_id', accountId)
        .maybeSingle()
      if (!member) {
        return NextResponse.json({ error: 'That user is not on this team' }, { status: 400 })
      }
    }

    const { error } = await supabase
      .from('conversations')
      .update({ assigned_agent_id: agentId })
      .eq('id', id)
      .eq('account_id', accountId)
    if (error) {
      console.error('[assign] update failed:', error.message)
      return NextResponse.json({ error: 'Failed to update assignment' }, { status: 500 })
    }

    // Notify only a real change to someone other than the person assigning.
    if (agentId && agentId !== userId && agentId !== conversation.assigned_agent_id) {
      const { data: assigner } = await supabase
        .from('profiles')
        .select('full_name')
        .eq('user_id', userId)
        .maybeSingle()
      const contact = (Array.isArray(conversation.contact)
        ? conversation.contact[0]
        : conversation.contact) as { name: string | null; phone: string | null } | null
      await notifyPushAssignment({
        accountId,
        assigneeUserId: agentId,
        assignerName: (assigner?.full_name as string | null) ?? null,
        conversationId: id,
        contactName: contact?.name ?? null,
        contactPhone: contact?.phone ?? null,
      })
    }

    return NextResponse.json({ ok: true, assigned_agent_id: agentId })
  } catch (err) {
    return toErrorResponse(err)
  }
}
