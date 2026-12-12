import { supabaseAdmin } from '@/lib/supabase/admin'
import { engineSendInteractiveButtons, engineSendText } from '@/lib/flows/meta-send'
import { getLatestGoldRates } from '@/lib/whatsapp/external-gold-rates'
import {
  getActiveGoldSubscription,
  subscribeToGoldAlerts,
  unsubscribeFromGoldAlerts,
} from '@/lib/gold-alerts/subscriptions'
import type { GoldAlertFrequency } from '@/lib/gold-alerts/plan'
import { parseConsentKeyword, setMarketingConsent } from './consent'

/**
 * WhatsApp side of consent (requirements doc #03, #08):
 *   - STOP / START keywords and the "Stop alerts" template button,
 *   - the one-time "get offers on WhatsApp?" question,
 *   - the gold rate alert offer shown after "Today's Rate".
 *
 * handleConsentInbound runs before every bot and even in human mode:
 * an opt-out must always be honoured.
 */

type Lang = 'en' | 'hi' | 'gu'

export const MARKETING_OPT_IN_BUTTON_IDS = ['OPTIN_YES', 'OPTIN_NO'] as const
export const GOLD_ALERT_BUTTON_IDS = [
  'GOLD_ALERT_DAILY',
  'GOLD_ALERT_WEEKLY',
  'GOLD_ALERT_BIG_MOVE',
] as const

const GOLD_ALERT_REOFFER_MS = 30 * 24 * 60 * 60 * 1000

interface Target {
  accountId: string
  userId: string
  conversationId: string
  contactId: string
}

function lang(value: unknown): Lang {
  return value === 'hi' || value === 'gu' ? value : 'en'
}

const COPY = {
  optInQuestion: {
    en: 'Would you like to receive offers, new arrivals and festive updates from Pradeep Jewellers on WhatsApp?\n\nYou can reply STOP anytime.',
    hi: 'क्या आप WhatsApp पर Pradeep Jewellers से offers, new arrivals और festive updates पाना चाहेंगे?\n\nआप कभी भी STOP लिखकर बंद कर सकते हैं.',
    gu: 'શું તમે WhatsApp પર Pradeep Jewellers તરફથી offers, new arrivals અને festive updates મેળવવા ઇચ્છો છો?\n\nતમે ક્યારેય પણ STOP લખીને બંધ કરી શકો છો.',
  },
  optInButtons: {
    en: ['Yes, send offers', 'No thanks'],
    hi: ['हाँ, भेजें', 'नहीं, धन्यवाद'],
    gu: ['હા, મોકલો', 'ના, આભાર'],
  },
  optedIn: {
    en: "Thank you! You'll receive our offers and updates. Reply STOP anytime to unsubscribe.",
    hi: 'धन्यवाद! आपको हमारे offers और updates मिलेंगे. बंद करने के लिए कभी भी STOP लिखें.',
    gu: 'આભાર! તમને અમારી offers અને updates મળશે. બંધ કરવા માટે ક્યારેય પણ STOP લખો.',
  },
  declined: {
    en: "No problem, we won't send you offers.",
    hi: 'कोई बात नहीं, हम आपको offers नहीं भेजेंगे.',
    gu: 'કોઈ વાંધો નહીં, અમે તમને offers નહીં મોકલીએ.',
  },
  resubscribed: {
    en: "Welcome back! You'll receive our offers and updates again. Reply STOP anytime.",
    hi: 'फिर से स्वागत है! आपको हमारे offers और updates फिर से मिलेंगे. बंद करने के लिए STOP लिखें.',
    gu: 'ફરી સ્વાગત છે! તમને અમારી offers અને updates ફરી મળશે. બંધ કરવા માટે STOP લખો.',
  },
  stoppedAll: {
    en: "You've been unsubscribed from offers and rate alerts. Reply START to subscribe again.",
    hi: 'आपको offers और rate alerts से unsubscribe कर दिया गया है. फिर से पाने के लिए START लिखें.',
    gu: 'તમને offers અને rate alerts માંથી unsubscribe કરવામાં આવ્યા છે. ફરી મેળવવા માટે START લખો.',
  },
  stoppedGold: {
    en: 'Gold rate alerts stopped. You can subscribe again from "Today\'s Rate" in the menu.',
    hi: 'Gold rate alerts बंद कर दिए गए हैं. Menu में "Today\'s Rate" से फिर से शुरू कर सकते हैं.',
    gu: 'Gold rate alerts બંધ કરવામાં આવ્યા છે. Menu માં "Today\'s Rate" થી ફરી શરૂ કરી શકો છો.',
  },
  goldOffer: {
    en: (t: string) =>
      `Would you like gold & silver rate updates on WhatsApp? Choose how often.\n\n"Big moves" = only when 22K changes by ${t}/g or more.`,
    hi: (t: string) =>
      `क्या आप WhatsApp पर gold और silver rate updates चाहेंगे? कितनी बार, चुनें.\n\n"बड़े बदलाव" = सिर्फ़ जब 22K में ${t}/g या ज़्यादा बदलाव हो.`,
    gu: (t: string) =>
      `શું તમે WhatsApp પર gold અને silver rate updates ઇચ્છો છો? કેટલી વાર, પસંદ કરો.\n\n"મોટા ફેરફાર" = ફક્ત જ્યારે 22K માં ${t}/g કે વધુ ફેરફાર થાય.`,
  },
  goldButtons: {
    en: ['Daily', 'Weekly', 'Big moves only'],
    hi: ['रोज़', 'हफ्ते में एक बार', 'बड़े बदलाव पर'],
    gu: ['દરરોજ', 'અઠવાડિયે એક વાર', 'મોટા ફેરફાર પર'],
  },
  goldSubscribed: {
    en: (f: string) => `Done! You'll get ${f} gold & silver rate updates. Reply STOP ALERTS anytime to stop.`,
    hi: (f: string) => `हो गया! आपको ${f} gold और silver rate updates मिलेंगे. बंद करने के लिए STOP ALERTS लिखें.`,
    gu: (f: string) => `થઈ ગયું! તમને ${f} gold અને silver rate updates મળશે. બંધ કરવા માટે STOP ALERTS લખો.`,
  },
  frequencyLabel: {
    en: { daily: 'daily', weekly: 'weekly', big_move: 'big-move' },
    hi: { daily: 'रोज़', weekly: 'हफ्ते में एक बार', big_move: 'बड़े बदलाव पर' },
    gu: { daily: 'દરરોજ', weekly: 'અઠવાડિયે એક વાર', big_move: 'મોટા ફેરફાર પર' },
  },
} as const

const FREQUENCY_BY_BUTTON: Record<(typeof GOLD_ALERT_BUTTON_IDS)[number], GoldAlertFrequency> = {
  GOLD_ALERT_DAILY: 'daily',
  GOLD_ALERT_WEEKLY: 'weekly',
  GOLD_ALERT_BIG_MOVE: 'big_move',
}

interface ConsentContactRow {
  preferred_language: string | null
  marketing_opt_in: boolean | null
  marketing_opt_out_at: string | null
  marketing_prompted_at: string | null
  gold_alert_prompted_at: string | null
}

async function loadContact(accountId: string, contactId: string): Promise<ConsentContactRow | null> {
  const { data } = await supabaseAdmin()
    .from('contacts')
    .select('preferred_language, marketing_opt_in, marketing_opt_out_at, marketing_prompted_at, gold_alert_prompted_at')
    .eq('id', contactId)
    .eq('account_id', accountId)
    .maybeSingle()
  return (data as ConsentContactRow | null) ?? null
}

async function current22k(): Promise<number | null> {
  try {
    return (await getLatestGoldRates()).rate22k?.rate_per_gram ?? null
  } catch {
    return null
  }
}

/**
 * Handle consent keywords and consent buttons. Returns true when the
 * message was a consent action (the caller then skips other bots).
 */
export async function handleConsentInbound(
  target: Target & { text: string | null; interactiveReplyId: string | null },
): Promise<boolean> {
  const replyId = target.interactiveReplyId
  const isOptInButton = MARKETING_OPT_IN_BUTTON_IDS.includes(
    replyId as (typeof MARKETING_OPT_IN_BUTTON_IDS)[number],
  )
  const isGoldButton = GOLD_ALERT_BUTTON_IDS.includes(
    replyId as (typeof GOLD_ALERT_BUTTON_IDS)[number],
  )
  // Typed text or a template quick-reply title ("Stop alerts").
  const consentKeyword = isOptInButton || isGoldButton ? null : parseConsentKeyword(target.text)
  if (!isOptInButton && !isGoldButton && !consentKeyword) return false

  const db = supabaseAdmin()
  const contact = await loadContact(target.accountId, target.contactId)
  if (!contact) return false
  const l = lang(contact.preferred_language)
  const base = { accountId: target.accountId, contactId: target.contactId }
  const reply = (text: string) => engineSendText({ ...target, text })

  if (isOptInButton) {
    const optIn = replyId === 'OPTIN_YES'
    await setMarketingConsent(db, {
      ...base,
      optIn,
      source: 'whatsapp_bot',
      detail: optIn ? 'opt-in question: yes' : 'opt-in question: no',
    })
    await reply(optIn ? COPY.optedIn[l] : COPY.declined[l])
    return true
  }

  if (isGoldButton) {
    const frequency = FREQUENCY_BY_BUTTON[replyId as (typeof GOLD_ALERT_BUTTON_IDS)[number]]
    await subscribeToGoldAlerts(db, {
      ...base,
      frequency,
      source: 'whatsapp_bot',
      baseline22k: await current22k(),
    })
    await reply(COPY.goldSubscribed[l](COPY.frequencyLabel[l][frequency]))
    return true
  }

  const kw = consentKeyword!
  if (kw.action === 'opt_in') {
    await setMarketingConsent(db, { ...base, optIn: true, source: 'whatsapp_keyword', detail: target.text })
    await reply(COPY.resubscribed[l])
    return true
  }

  if (kw.topic === 'gold_alerts') {
    await unsubscribeFromGoldAlerts(db, { ...base, source: 'whatsapp_keyword' })
    await reply(COPY.stoppedGold[l])
    return true
  }

  // STOP: withdraw marketing consent and stop rate alerts.
  await unsubscribeFromGoldAlerts(db, { ...base, source: 'whatsapp_keyword' })
  await setMarketingConsent(db, { ...base, optIn: false, source: 'whatsapp_keyword', detail: target.text })
  await reply(COPY.stoppedAll[l])
  return true
}

/**
 * Ask once whether the customer wants offers. No-op when already
 * opted in, already asked, or the customer previously said STOP.
 */
export async function maybeAskMarketingOptIn(target: Target): Promise<void> {
  try {
    const contact = await loadContact(target.accountId, target.contactId)
    if (!contact || contact.marketing_opt_in || contact.marketing_prompted_at || contact.marketing_opt_out_at) {
      return
    }
    const l = lang(contact.preferred_language)
    await supabaseAdmin()
      .from('contacts')
      .update({ marketing_prompted_at: new Date().toISOString() })
      .eq('id', target.contactId)
      .eq('account_id', target.accountId)
    const [yes, no] = COPY.optInButtons[l]
    await engineSendInteractiveButtons({
      ...target,
      bodyText: COPY.optInQuestion[l],
      buttons: [
        { id: 'OPTIN_YES', title: yes },
        { id: 'OPTIN_NO', title: no },
      ],
    })
  } catch (error) {
    console.error('[consent] marketing opt-in prompt failed:', error instanceof Error ? error.message : error)
  }
}

/**
 * After showing today's rate, offer rate alerts when alerts are
 * enabled, the customer is not subscribed, has not said STOP, and was
 * not offered in the last 30 days.
 */
export async function maybeOfferGoldAlerts(target: Target): Promise<void> {
  try {
    const db = supabaseAdmin()
    const { data: settings } = await db
      .from('gold_rate_alert_settings')
      .select('enabled, template_name, big_move_threshold')
      .eq('account_id', target.accountId)
      .maybeSingle()
    if (!settings?.enabled || !settings.template_name) return

    const contact = await loadContact(target.accountId, target.contactId)
    if (!contact) return
    if (!contact.marketing_opt_in && contact.marketing_opt_out_at) return
    if (
      contact.gold_alert_prompted_at &&
      Date.now() - Date.parse(contact.gold_alert_prompted_at) < GOLD_ALERT_REOFFER_MS
    ) {
      return
    }
    if (await getActiveGoldSubscription(db, target.accountId, target.contactId)) return

    await db
      .from('contacts')
      .update({ gold_alert_prompted_at: new Date().toISOString() })
      .eq('id', target.contactId)
      .eq('account_id', target.accountId)

    const l = lang(contact.preferred_language)
    const threshold = `₹${Number(settings.big_move_threshold).toLocaleString('en-IN')}`
    const [daily, weekly, bigMove] = COPY.goldButtons[l]
    await engineSendInteractiveButtons({
      ...target,
      bodyText: COPY.goldOffer[l](threshold),
      buttons: [
        { id: 'GOLD_ALERT_DAILY', title: daily },
        { id: 'GOLD_ALERT_WEEKLY', title: weekly },
        { id: 'GOLD_ALERT_BIG_MOVE', title: bigMove },
      ],
    })
  } catch (error) {
    console.error('[consent] gold alert offer failed:', error instanceof Error ? error.message : error)
  }
}
