import type { SupabaseClient } from '@supabase/supabase-js'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { decrypt } from '@/lib/whatsapp/encryption'
import { sendTemplateMessage } from '@/lib/whatsapp/meta-api'
import {
  isRecipientNotAllowedError,
  isValidE164,
  phoneVariants,
  sanitizePhoneForMeta,
} from '@/lib/whatsapp/phone-utils'
import { isMessageTemplate } from '@/lib/whatsapp/template-row-guard'
import { logMarketingSends } from '@/lib/marketing/consent'
import { countTemplateVariables, isSendTimeReached, istParts } from '@/lib/gold-alerts/plan'
import type { MessageTemplate } from '@/types'
import {
  birthdayMonthDay,
  birthdayTemplateProblem,
  buildBirthdayTemplateParams,
  isBirthdayToday,
  wishYear,
} from './plan'

/** Stop sending before the platform's 60s function limit. */
const TIME_BUDGET_MS = 40_000
const MAX_SENDS_PER_RUN = 300
const CONCURRENCY = 8
const PAGE = 1000

interface WishSettings {
  account_id: string
  template_name: string | null
  template_language: string
  send_hour_ist: number
  send_minute_ist: number
}

interface Candidate {
  id: string
  name: string | null
  phone: string
}

export interface BirthdayRunResult {
  accountId: string
  due: number
  sent: number
  failed: number
  error?: string
}

interface SendContext {
  db: SupabaseClient
  accountId: string
  phoneNumberId: string
  accessToken: string
  template: MessageTemplate
  variableCount: number
}

async function loadSendContext(db: SupabaseClient, settings: WishSettings): Promise<SendContext> {
  const accountId = settings.account_id
  if (!settings.template_name) throw new Error('Choose a birthday template in Settings')

  const { data: config } = await db
    .from('whatsapp_config')
    .select('phone_number_id, access_token')
    .eq('account_id', accountId)
    .maybeSingle()
  if (!config?.access_token || !config.phone_number_id) {
    throw new Error('WhatsApp is not configured for this account')
  }

  const { data: row } = await db
    .from('message_templates')
    .select('*')
    .eq('account_id', accountId)
    .eq('name', settings.template_name)
    .eq('language', settings.template_language)
    .maybeSingle()
  if (!row || !isMessageTemplate(row)) {
    throw new Error(
      `Template "${settings.template_name}" (${settings.template_language}) not found — sync templates in Settings`,
    )
  }
  if (row.status && row.status.toUpperCase() !== 'APPROVED') {
    throw new Error(`Template "${row.name}" is ${row.status}, not Approved`)
  }
  const variableCount = countTemplateVariables(row.body_text)
  const problem = birthdayTemplateProblem(variableCount)
  if (problem) throw new Error(problem)

  return {
    db,
    accountId,
    phoneNumberId: config.phone_number_id as string,
    accessToken: decrypt(config.access_token as string),
    template: row,
    variableCount,
  }
}

function renderBody(template: MessageTemplate, params: string[]): string {
  return template.body_text.replace(/\{\{(\d+)\}\}/g, (m, n) => params[Number(n) - 1] ?? m)
}

/** Send the wish to one contact and record it in the inbox. */
async function sendWish(ctx: SendContext, contact: Candidate): Promise<string> {
  const sanitized = sanitizePhoneForMeta(contact.phone)
  if (!isValidE164(sanitized)) throw new Error(`invalid phone ${contact.phone}`)
  const params = buildBirthdayTemplateParams(contact.name, ctx.variableCount)

  let messageId: string | null = null
  let lastError: unknown = null
  for (const variant of phoneVariants(sanitized)) {
    try {
      const r = await sendTemplateMessage({
        phoneNumberId: ctx.phoneNumberId,
        accessToken: ctx.accessToken,
        to: variant,
        templateName: ctx.template.name,
        language: ctx.template.language ?? 'en',
        template: ctx.template,
        messageParams: {
          body: params,
          headerMediaUrl: ctx.template.header_media_url ?? undefined,
        },
      })
      messageId = r.messageId
      lastError = null
      break
    } catch (err) {
      lastError = err
      const msg = err instanceof Error ? err.message : String(err)
      if (!isRecipientNotAllowedError(msg)) break
    }
  }
  if (!messageId) throw lastError instanceof Error ? lastError : new Error(String(lastError))

  const { data: conversation } = await ctx.db
    .from('conversations')
    .select('id')
    .eq('account_id', ctx.accountId)
    .eq('contact_id', contact.id)
    .order('last_message_at', { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle()
  if (conversation?.id) {
    const now = new Date().toISOString()
    await ctx.db.from('messages').insert({
      conversation_id: conversation.id,
      sender_type: 'bot',
      content_type: 'template',
      content_text: renderBody(ctx.template, params),
      template_name: ctx.template.name,
      message_id: messageId,
      status: 'sent',
    })
    await ctx.db
      .from('conversations')
      .update({
        last_message_text: `[template:${ctx.template.name}]`,
        last_message_at: now,
        updated_at: now,
      })
      .eq('id', conversation.id)
  }
  return messageId
}

async function mapPool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>) {
  let index = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const item = items[index++]
      await fn(item)
    }
  })
  await Promise.all(workers)
}

/**
 * Customers whose birthday is today who agreed to marketing messages and
 * have not been wished yet this year. A customer who said "No, thanks" to
 * the birthday question is never included.
 */
async function loadDueContacts(
  db: SupabaseClient,
  accountId: string,
  today: string,
): Promise<Candidate[]> {
  const matches: Candidate[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from('contacts')
      .select('id, name, phone, birth_month, birth_day, birth_date, birthday_prompt_status')
      .eq('account_id', accountId)
      .eq('marketing_opt_in', true)
      .or('birth_date.not.is.null,birth_month.not.is.null')
      .order('id')
      .range(from, from + PAGE - 1)
    if (error) throw new Error(`Failed to load contacts: ${error.message}`)
    for (const c of data ?? []) {
      if (!c.phone || c.birthday_prompt_status === 'declined') continue
      const birthday = birthdayMonthDay(c)
      if (birthday && isBirthdayToday(birthday, today)) {
        matches.push({ id: c.id as string, name: (c.name as string | null) ?? null, phone: c.phone as string })
      }
    }
    if ((data ?? []).length < PAGE) break
  }
  if (matches.length === 0) return []

  const alreadyWished = new Set<string>()
  const year = wishYear(today)
  for (let i = 0; i < matches.length; i += PAGE) {
    const { data } = await db
      .from('birthday_wish_sent')
      .select('contact_id')
      .eq('account_id', accountId)
      .eq('wish_year', year)
      .in('contact_id', matches.slice(i, i + PAGE).map((c) => c.id))
    for (const r of data ?? []) alreadyWished.add(r.contact_id as string)
  }
  return matches.filter((c) => !alreadyWished.has(c.id))
}

async function recordRun(
  db: SupabaseClient,
  accountId: string,
  recipients: number,
  sent: number,
  failed: number,
  error: string | null,
) {
  await db
    .from('birthday_wish_runs')
    .insert({ account_id: accountId, recipients, sent, failed, error })
}

async function runForAccount(
  db: SupabaseClient,
  settings: WishSettings,
  deadline: number,
): Promise<BirthdayRunResult> {
  const accountId = settings.account_id
  const today = istParts()
  if (!isSendTimeReached(settings, today)) return { accountId, due: 0, sent: 0, failed: 0 }

  let due: Candidate[]
  try {
    due = (await loadDueContacts(db, accountId, today.date)).slice(0, MAX_SENDS_PER_RUN)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return { accountId, due: 0, sent: 0, failed: 0, error: message }
  }
  if (due.length === 0) return { accountId, due: 0, sent: 0, failed: 0 }

  let ctx: SendContext
  try {
    ctx = await loadSendContext(db, settings)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await recordRun(db, accountId, due.length, 0, 0, message)
    return { accountId, due: due.length, sent: 0, failed: 0, error: message }
  }

  let sent = 0
  let failed = 0
  let attempted = 0
  const year = wishYear(today.date)
  const logRows: Parameters<typeof logMarketingSends>[1] = []

  await mapPool(due, CONCURRENCY, async (contact) => {
    if (Date.now() > deadline) return // left for the next run
    attempted++
    try {
      const messageId = await sendWish(ctx, contact)
      sent++
      await db.from('birthday_wish_sent').upsert(
        {
          account_id: accountId,
          contact_id: contact.id,
          wish_year: year,
          template_name: ctx.template.name,
          whatsapp_message_id: messageId,
        },
        { onConflict: 'contact_id,wish_year', ignoreDuplicates: true },
      )
      logRows.push({
        accountId,
        contactId: contact.id,
        kind: 'birthday',
        templateName: ctx.template.name,
        whatsappMessageId: messageId,
      })
    } catch (err) {
      failed++
      console.error('[birthday-wishes] send failed:', {
        contactId: contact.id,
        error: err instanceof Error ? err.message : err,
      })
    }
  })

  await logMarketingSends(db, logRows)
  await recordRun(db, accountId, attempted, sent, failed, null)
  return { accountId, due: due.length, sent, failed }
}

/** Entry point for the cron route. */
export async function runBirthdayWishes(): Promise<{
  accounts: BirthdayRunResult[]
  error?: string
}> {
  const db = supabaseAdmin()
  const deadline = Date.now() + TIME_BUDGET_MS

  const { data: rows, error } = await db
    .from('birthday_wish_settings')
    .select('account_id, template_name, template_language, send_hour_ist, send_minute_ist')
    .eq('enabled', true)
  if (error) return { accounts: [], error: error.message }

  const accounts: BirthdayRunResult[] = []
  for (const row of rows ?? []) {
    accounts.push(await runForAccount(db, row as WishSettings, deadline))
  }
  return { accounts }
}
