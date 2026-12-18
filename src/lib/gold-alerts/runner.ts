import type { SupabaseClient } from '@supabase/supabase-js'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { decrypt } from '@/lib/whatsapp/encryption'
import { getLatestGoldRates } from '@/lib/whatsapp/external-gold-rates'
import { sendTemplateMessage } from '@/lib/whatsapp/meta-api'
import {
  isRecipientNotAllowedError,
  isValidE164,
  phoneVariants,
  sanitizePhoneForMeta,
} from '@/lib/whatsapp/phone-utils'
import { isMessageTemplate } from '@/lib/whatsapp/template-row-guard'
import { logMarketingSends } from '@/lib/marketing/consent'
import type { MessageTemplate } from '@/types'
import {
  buildAlertTemplateParams,
  catalogButtonParams,
  countTemplateVariables,
  isSendTimeReached,
  istParts,
  pickDesignForDay,
  rateKey,
  selectDueSubscriptions,
  type AlertRates,
  type CampaignDesign,
  type GoldAlertFrequency,
  type GoldAlertSettings,
} from './plan'

/** Stop sending before the platform's 60s function limit. */
const TIME_BUDGET_MS = 40_000
const MAX_SENDS_PER_RUN = 300
const CONCURRENCY = 8

export async function loadAlertRates(): Promise<AlertRates> {
  const rates = await getLatestGoldRates()
  const find = (metal: string, purity: string) =>
    rates.all.find((r) => r.metal === metal && r.purity_label === purity)?.rate_per_gram ?? null
  const byKey: Record<string, number> = {}
  for (const r of rates.all) {
    if (r.metal && r.purity_label && Number.isFinite(r.rate_per_gram)) {
      byKey[rateKey(r.metal, r.purity_label)] ??= r.rate_per_gram
    }
  }
  return {
    rate22k: rates.rate22k?.rate_per_gram ?? null,
    rate24k: find('gold', '24K') ?? byKey[rateKey('gold', '24K')] ?? null,
    rateSilver: rates.rateSilver?.rate_per_gram ?? null,
    byKey,
  }
}

interface SendContext {
  db: SupabaseClient
  accountId: string
  phoneNumberId: string
  accessToken: string
  template: MessageTemplate
  params: string[]
  /** Today's design, when the template has an image header and designs exist. */
  design: CampaignDesign | null
  buttonParams: Record<number, string>
}

function renderBody(template: MessageTemplate, params: string[]): string {
  return template.body_text.replace(/\{\{(\d+)\}\}/g, (m, n) => params[Number(n) - 1] ?? m)
}

async function loadSendContext(
  db: SupabaseClient,
  accountId: string,
  settings: GoldAlertSettings,
  rates: AlertRates,
): Promise<SendContext> {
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

  let design: CampaignDesign | null = null
  if (row.header_type === 'image') {
    const { data: designs } = await db
      .from('gold_rate_campaign_designs')
      .select('id, image_url, title, active, last_shown_on, created_at')
      .eq('account_id', accountId)
      .eq('active', true)
    design = pickDesignForDay((designs ?? []) as CampaignDesign[], istParts().date)
    if (!design && !row.header_media_url) {
      throw new Error('The template has an image header — add a design in Settings › Marketing')
    }
  }

  return {
    db,
    accountId,
    phoneNumberId: config.phone_number_id as string,
    accessToken: decrypt(config.access_token as string),
    template: row,
    params: buildAlertTemplateParams(rates, Date.now(), countTemplateVariables(row.body_text)),
    design,
    buttonParams: catalogButtonParams(row.buttons, settings.catalog_url),
  }
}

/** Mark today's design as shown, once per IST day. */
async function markDesignShown(ctx: SendContext) {
  const design = ctx.design
  if (!design) return
  const today = istParts().date
  if (design.last_shown_on === today) return
  const { data: current } = await ctx.db
    .from('gold_rate_campaign_designs')
    .select('times_shown')
    .eq('id', design.id)
    .maybeSingle()
  await ctx.db
    .from('gold_rate_campaign_designs')
    .update({ last_shown_on: today, times_shown: Number(current?.times_shown ?? 0) + 1 })
    .eq('id', design.id)
  design.last_shown_on = today
}

/**
 * Audience "all_opted_in": give every opted-in contact without a
 * subscription row a daily one. Contacts who stopped alerts keep their
 * inactive row, so they are never re-added.
 */
export async function enrolOptedInContacts(
  db: SupabaseClient,
  accountId: string,
  baseline22k: number | null,
): Promise<number> {
  const PAGE = 1000
  const optedIn: string[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from('contacts')
      .select('id')
      .eq('account_id', accountId)
      .eq('marketing_opt_in', true)
      .order('id')
      .range(from, from + PAGE - 1)
    if (error) throw new Error(`Failed to load opted-in contacts: ${error.message}`)
    const ids = (data ?? []).map((r) => r.id as string)
    optedIn.push(...ids)
    if (ids.length < PAGE) break
  }
  if (optedIn.length === 0) return 0

  const known = new Set<string>()
  for (let i = 0; i < optedIn.length; i += PAGE) {
    const { data } = await db
      .from('gold_rate_subscriptions')
      .select('contact_id')
      .in('contact_id', optedIn.slice(i, i + PAGE))
    for (const r of data ?? []) known.add(r.contact_id as string)
  }
  const missing = optedIn.filter((id) => !known.has(id))
  if (missing.length === 0) return 0

  const now = new Date().toISOString()
  for (let i = 0; i < missing.length; i += PAGE) {
    const { error } = await db.from('gold_rate_subscriptions').upsert(
      missing.slice(i, i + PAGE).map((contactId) => ({
        account_id: accountId,
        contact_id: contactId,
        frequency: 'daily',
        active: true,
        source: 'daily_campaign',
        subscribed_at: now,
        last_alert_rate_22k: baseline22k,
        updated_at: now,
      })),
      { onConflict: 'contact_id', ignoreDuplicates: true },
    )
    if (error) throw new Error(`Failed to enrol opted-in contacts: ${error.message}`)
  }
  return missing.length
}

/** Send the alert template to one contact; records it in the inbox. */
async function sendAlert(
  ctx: SendContext,
  contact: { id: string; phone: string },
): Promise<string> {
  const sanitized = sanitizePhoneForMeta(contact.phone)
  if (!isValidE164(sanitized)) throw new Error(`invalid phone ${contact.phone}`)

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
          body: ctx.params,
          headerMediaUrl: ctx.design?.image_url,
          buttonParams: ctx.buttonParams,
        },
      })
      messageId = r.messageId
      lastError = null
      await markDesignShown(ctx)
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
      content_text: renderBody(ctx.template, ctx.params),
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

export interface AccountRunResult {
  accountId: string
  due: number
  sent: number
  failed: number
  error?: string
}

interface SubscriptionRow {
  id: string
  contact_id: string
  frequency: GoldAlertFrequency
  last_alert_at: string | null
  last_alert_rate_22k: number | null
  contacts: { id: string; phone: string; marketing_opt_in: boolean } | null
}

async function runForAccount(
  db: SupabaseClient,
  settings: GoldAlertSettings & { account_id: string },
  rates: AlertRates,
  deadline: number,
): Promise<AccountRunResult> {
  const accountId = settings.account_id
  if (settings.audience === 'all_opted_in' && isSendTimeReached(settings, istParts())) {
    try {
      await enrolOptedInContacts(db, accountId, rates.rate22k)
    } catch (err) {
      console.error('[gold-alerts] enrolment failed:', err instanceof Error ? err.message : err)
    }
  }
  const { data: subs, error } = await db
    .from('gold_rate_subscriptions')
    .select(
      'id, contact_id, frequency, last_alert_at, last_alert_rate_22k, contacts!inner(id, phone, marketing_opt_in)',
    )
    .eq('account_id', accountId)
    .eq('active', true)
  if (error) return { accountId, due: 0, sent: 0, failed: 0, error: error.message }

  const rows = ((subs ?? []) as unknown as SubscriptionRow[])
    .filter((s) => s.contacts?.marketing_opt_in && s.contacts.phone)
    .map((s) => ({
      ...s,
      last_alert_rate_22k: s.last_alert_rate_22k == null ? null : Number(s.last_alert_rate_22k),
    }))

  const due = selectDueSubscriptions({
    settings,
    subscriptions: rows,
    current22k: rates.rate22k,
  }).slice(0, MAX_SENDS_PER_RUN)
  if (due.length === 0) return { accountId, due: 0, sent: 0, failed: 0 }

  let ctx: SendContext
  try {
    ctx = await loadSendContext(db, accountId, settings, rates)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await recordRun(db, accountId, due[0].kind, rates, due.length, 0, 0, message)
    return { accountId, due: due.length, sent: 0, failed: 0, error: message }
  }

  const counts = new Map<GoldAlertFrequency, { sent: number; failed: number; total: number }>()
  const logRows: Parameters<typeof logMarketingSends>[1] = []

  await mapPool(due, CONCURRENCY, async ({ subscription, kind }) => {
    const c = counts.get(kind) ?? { sent: 0, failed: 0, total: 0 }
    counts.set(kind, c)
    if (Date.now() > deadline) return // left for the next run
    c.total++
    try {
      const messageId = await sendAlert(ctx, subscription.contacts!)
      c.sent++
      await db
        .from('gold_rate_subscriptions')
        .update({
          last_alert_at: new Date().toISOString(),
          last_alert_rate_22k: rates.rate22k ?? subscription.last_alert_rate_22k,
          updated_at: new Date().toISOString(),
        })
        .eq('id', subscription.id)
      logRows.push({
        accountId,
        contactId: subscription.contact_id,
        kind: 'gold_alert',
        templateName: ctx.template.name,
        whatsappMessageId: messageId,
      })
    } catch (err) {
      c.failed++
      console.error('[gold-alerts] send failed:', {
        subscriptionId: subscription.id,
        error: err instanceof Error ? err.message : err,
      })
    }
  })

  await logMarketingSends(db, logRows)
  let sent = 0
  let failed = 0
  for (const [kind, c] of counts) {
    if (c.total === 0) continue
    sent += c.sent
    failed += c.failed
    await recordRun(db, accountId, kind, rates, c.total, c.sent, c.failed, null)
  }
  return { accountId, due: due.length, sent, failed }
}

async function recordRun(
  db: SupabaseClient,
  accountId: string,
  kind: GoldAlertFrequency | 'test',
  rates: AlertRates,
  recipients: number,
  sent: number,
  failed: number,
  error: string | null,
) {
  await db.from('gold_rate_alert_runs').insert({
    account_id: accountId,
    kind,
    rate_22k: rates.rate22k,
    rate_24k: rates.rate24k,
    rate_silver: rates.rateSilver,
    recipients,
    sent,
    failed,
    error,
  })
}

/** Entry point for the cron route. */
export async function runGoldRateAlerts(): Promise<{
  accounts: AccountRunResult[]
  error?: string
}> {
  const db = supabaseAdmin()
  const deadline = Date.now() + TIME_BUDGET_MS

  const { data: settingsRows, error } = await db
    .from('gold_rate_alert_settings')
    .select('*')
    .eq('enabled', true)
  if (error) return { accounts: [], error: error.message }
  if (!settingsRows || settingsRows.length === 0) return { accounts: [] }

  let rates: AlertRates
  try {
    rates = await loadAlertRates()
  } catch (err) {
    return { accounts: [], error: err instanceof Error ? err.message : String(err) }
  }

  const accounts: AccountRunResult[] = []
  for (const row of settingsRows) {
    const settings = {
      ...row,
      big_move_threshold: Number(row.big_move_threshold),
    } as GoldAlertSettings & { account_id: string }
    accounts.push(await runForAccount(db, settings, rates, deadline))
  }
  return { accounts }
}

/** Send one test alert to a contact, ignoring schedule and subscription. */
export async function sendTestGoldAlert(args: {
  accountId: string
  contactId: string
}): Promise<{ messageId: string }> {
  const db = supabaseAdmin()
  const { data: settingsRow } = await db
    .from('gold_rate_alert_settings')
    .select('*')
    .eq('account_id', args.accountId)
    .maybeSingle()
  if (!settingsRow?.template_name) throw new Error('Choose an alert template first')

  const { data: contact } = await db
    .from('contacts')
    .select('id, phone')
    .eq('id', args.contactId)
    .eq('account_id', args.accountId)
    .maybeSingle()
  if (!contact) throw new Error('Contact not found')

  const rates = await loadAlertRates()
  const ctx = await loadSendContext(
    db,
    args.accountId,
    settingsRow as GoldAlertSettings,
    rates,
  )
  try {
    const messageId = await sendAlert(ctx, contact as { id: string; phone: string })
    await recordRun(db, args.accountId, 'test', rates, 1, 1, 0, null)
    return { messageId }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await recordRun(db, args.accountId, 'test', rates, 1, 0, 1, message)
    throw err
  }
}
