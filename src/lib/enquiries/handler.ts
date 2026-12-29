import { supabaseAdmin } from '@/lib/supabase/admin'
import { engineSendText } from '@/lib/flows/meta-send'
import { sendPush } from '@/lib/push/send'
import { findStorefrontProduct, searchStorefrontByWords, type EnquiredProduct } from '@/lib/catalogue/storefront'
import { isRateQuestion } from '@/lib/gold-alerts/plan'
import {
  buildEnquiryPush,
  detectProductEnquiry,
  enquiryReplyText,
  extractProductWords,
  resolveNameMatches,
  type EnquiryLanguage,
  type ProductEnquiryHit,
} from './plan'

/** The same enquiry from the same customer inside this window is not counted twice. */
const DUPLICATE_WINDOW_MS = 6 * 60 * 60 * 1000
/** Staff get a follow-up due this long after the enquiry (they are also pushed straight away). */
const FOLLOW_UP_DUE_MS = 60 * 60 * 1000
const PUSH_BUDGET_MS = 4000

/**
 * A customer asked about one particular product (the app's Enquire message,
 * or a SKU). We:
 *   1. find the product in the storefront (best effort),
 *   2. save the enquiry (the Catalogue counts these),
 *   3. hand the chat to the next agent in round-robin, unless it already has an owner,
 *   4. add a follow-up for that agent,
 *   5. tell the customer an executive will reach out,
 *   6. push the agent.
 * Returns true when the message was an enquiry (the bot then stops).
 */
export async function handleProductEnquiryFromInbound(args: {
  accountId: string
  userId: string
  conversationId: string
  contactId: string
  inboundText: string
  language: EnquiryLanguage
}): Promise<boolean> {
  let hit: ProductEnquiryHit | null = detectProductEnquiry(args.inboundText)
  let product: EnquiredProduct | null = null
  if (hit) {
    product = await findStorefrontProduct(hit)
  } else if (!isRateQuestion(args.inboundText)) {
    // "I'm interested in Ladies solitaire ring": look for it in the catalogue.
    const tokens = extractProductWords(args.inboundText)
    if (!tokens) return false
    const found = resolveNameMatches(tokens, await searchStorefrontByWords(tokens))
    if (!found.enquiry) return false
    product = found.product
    hit = { source: 'typed_name', name: tokens.join(' ') }
  }
  if (!hit) return false

  const db = supabaseAdmin()
  const productName = product?.name ?? hit.name ?? null
  const sku = product?.sku ?? hit.sku ?? null

  let pushTarget: { userId: string | null; enquiryId: string } | null = null
  let contact: { name: string | null; phone: string | null } | null = null

  try {
    const { data: contactRow } = await db
      .from('contacts')
      .select('name, phone')
      .eq('id', args.contactId)
      .eq('account_id', args.accountId)
      .maybeSingle()
    contact = contactRow

    if (!(await isDuplicate(args, product?.id ?? null, sku, productName))) {
      // A new customer who has not picked a language is answered in English.
      await db
        .from('contacts')
        .update({ preferred_language: 'en', conversation_state: 'FLOW_COMPLETED' })
        .eq('id', args.contactId)
        .eq('account_id', args.accountId)
        .is('preferred_language', null)

      const assignee = await assignChat(args)

      const label = productName ?? sku ?? 'a product'
      const { data: followUp } = await db
        .from('follow_ups')
        .insert({
          account_id: args.accountId,
          contact_id: args.contactId,
          conversation_id: args.conversationId,
          assigned_to: assignee,
          note: `Enquiry about ${label}${sku && productName ? ` (${sku})` : ''}`,
          due_at: new Date(Date.now() + FOLLOW_UP_DUE_MS).toISOString(),
          source: 'product_enquiry',
        })
        .select('id')
        .single()

      const { data: enquiry, error } = await db
        .from('product_enquiries')
        .insert({
          account_id: args.accountId,
          contact_id: args.contactId,
          conversation_id: args.conversationId,
          storefront_product_id: product?.id ?? null,
          sku,
          product_name: productName,
          source: hit.source,
          message_text: args.inboundText.slice(0, 1000),
          assigned_to: assignee,
          follow_up_id: followUp?.id ?? null,
        })
        .select('id')
        .single()
      if (error) throw new Error(error.message)
      pushTarget = { userId: assignee, enquiryId: enquiry.id }
    }
  } catch (err) {
    // Recording must never stop the customer from getting an answer.
    console.error('[enquiry] could not record the enquiry:', err instanceof Error ? err.message : err)
  }

  await engineSendText({
    accountId: args.accountId,
    userId: args.userId,
    conversationId: args.conversationId,
    contactId: args.contactId,
    text: enquiryReplyText(args.language),
  })

  if (pushTarget) {
    const payload = buildEnquiryPush({
      enquiryId: pushTarget.enquiryId,
      conversationId: args.conversationId,
      productName,
      sku,
      contactName: contact?.name,
      contactPhone: contact?.phone,
    })
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      sendPush({ accountId: args.accountId, userId: pushTarget.userId ?? undefined, payload }),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, PUSH_BUDGET_MS)
      }),
    ]).catch((err) => console.error('[enquiry] push failed:', err instanceof Error ? err.message : err))
    if (timer) clearTimeout(timer)
  }
  return true
}

async function isDuplicate(
  args: { accountId: string; contactId: string },
  productId: string | null,
  sku: string | null,
  name: string | null,
): Promise<boolean> {
  let query = supabaseAdmin()
    .from('product_enquiries')
    .select('id')
    .eq('account_id', args.accountId)
    .eq('contact_id', args.contactId)
    .gt('created_at', new Date(Date.now() - DUPLICATE_WINDOW_MS).toISOString())
    .limit(1)
  if (productId) query = query.eq('storefront_product_id', productId)
  else if (sku) query = query.eq('sku', sku)
  else if (name) query = query.eq('product_name', name)
  else query = query.is('storefront_product_id', null).is('sku', null).is('product_name', null)
  const { data } = await query
  return (data ?? []).length > 0
}

/**
 * Who owns this chat now. A chat that already has an owner keeps them;
 * otherwise the next agent in round-robin gets it (null when auto-assign
 * is off or the account has nobody to give it to).
 */
async function assignChat(args: { accountId: string; conversationId: string }): Promise<string | null> {
  const db = supabaseAdmin()
  const { data: conv } = await db
    .from('conversations')
    .select('assigned_agent_id')
    .eq('id', args.conversationId)
    .eq('account_id', args.accountId)
    .maybeSingle()
  if (conv?.assigned_agent_id) return conv.assigned_agent_id as string

  const { data: next, error } = await db.rpc('assign_next_enquiry_agent', { p_account: args.accountId })
  if (error) {
    console.error('[enquiry] round-robin failed:', error.message)
    return null
  }
  const assignee = (next as string | null) ?? null
  const update: Record<string, unknown> = { status: 'open', updated_at: new Date().toISOString() }
  if (assignee) update.assigned_agent_id = assignee
  await db.from('conversations').update(update).eq('id', args.conversationId).eq('account_id', args.accountId)
  return assignee
}
