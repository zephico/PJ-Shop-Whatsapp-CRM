import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'

const DEFAULTS = {
  enabled: false,
  template_name: null as string | null,
  template_language: 'en',
  big_move_threshold: 100,
  send_hour_ist: 10,
  send_minute_ist: 0,
  weekly_day: 1,
  audience: 'subscribers' as 'subscribers' | 'all_opted_in',
  catalog_url: null as string | null,
}

/** GET: settings, subscriber counts by frequency, and the last runs. */
export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()

    const [{ data: settings }, { data: subs }, { data: runs }, { count: optedIn }] = await Promise.all([
      supabase.from('gold_rate_alert_settings').select('*').eq('account_id', accountId).maybeSingle(),
      supabase
        .from('gold_rate_subscriptions')
        .select('frequency')
        .eq('account_id', accountId)
        .eq('active', true),
      supabase
        .from('gold_rate_alert_runs')
        .select('*')
        .eq('account_id', accountId)
        .order('created_at', { ascending: false })
        .limit(10),
      supabase
        .from('contacts')
        .select('id', { count: 'exact', head: true })
        .eq('account_id', accountId)
        .eq('marketing_opt_in', true),
    ])

    const subscribers = { daily: 0, weekly: 0, big_move: 0 }
    for (const s of subs ?? []) {
      const f = s.frequency as keyof typeof subscribers
      if (f in subscribers) subscribers[f]++
    }

    return NextResponse.json({
      settings: settings ?? { account_id: accountId, ...DEFAULTS },
      subscribers,
      optedIn: optedIn ?? 0,
      runs: runs ?? [],
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

function intInRange(value: unknown, min: number, max: number): number | null {
  const n = Number(value)
  return Number.isInteger(n) && n >= min && n <= max ? n : null
}

/** PUT: save settings. Admin+. */
export async function PUT(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const body = (await request.json()) as Record<string, unknown>

    const threshold = Number(body.big_move_threshold)
    const sendHour = intInRange(body.send_hour_ist, 6, 21)
    const sendMinute = intInRange(body.send_minute_ist ?? 0, 0, 59)
    const weeklyDay = intInRange(body.weekly_day, 0, 6)
    const templateName =
      typeof body.template_name === 'string' && body.template_name.trim()
        ? body.template_name.trim()
        : null
    const templateLanguage =
      typeof body.template_language === 'string' && body.template_language.trim()
        ? body.template_language.trim()
        : 'en'

    if (!Number.isFinite(threshold) || threshold <= 0 || threshold > 100000) {
      return NextResponse.json({ error: 'Big move threshold must be a positive amount' }, { status: 400 })
    }
    if (sendHour == null) {
      return NextResponse.json({ error: 'Send hour must be between 6 and 21' }, { status: 400 })
    }
    if (sendMinute == null) {
      return NextResponse.json({ error: 'Send minute must be between 0 and 59' }, { status: 400 })
    }
    if (weeklyDay == null) {
      return NextResponse.json({ error: 'Weekly day must be 0 (Sun) to 6 (Sat)' }, { status: 400 })
    }
    const audience = body.audience === 'all_opted_in' ? 'all_opted_in' : 'subscribers'
    let catalogUrl: string | null = null
    if (typeof body.catalog_url === 'string' && body.catalog_url.trim()) {
      catalogUrl = body.catalog_url.trim()
      let parsed: URL | null = null
      try {
        parsed = new URL(catalogUrl)
      } catch {
        parsed = null
      }
      if (!parsed || parsed.protocol !== 'https:') {
        return NextResponse.json({ error: 'Catalog link must be a full https:// address' }, { status: 400 })
      }
    }
    if (body.enabled === true && !templateName) {
      return NextResponse.json({ error: 'Choose an approved template before enabling alerts' }, { status: 400 })
    }

    const { data, error } = await supabase
      .from('gold_rate_alert_settings')
      .upsert(
        {
          account_id: accountId,
          enabled: body.enabled === true,
          template_name: templateName,
          template_language: templateLanguage,
          big_move_threshold: threshold,
          send_hour_ist: sendHour,
          send_minute_ist: sendMinute,
          weekly_day: weeklyDay,
          audience,
          catalog_url: catalogUrl,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'account_id' },
      )
      .select('*')
      .single()
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })
    return NextResponse.json({ settings: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}
