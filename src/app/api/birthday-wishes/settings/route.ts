import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'

const DEFAULTS = {
  enabled: false,
  template_name: null as string | null,
  template_language: 'en',
  send_hour_ist: 10,
  send_minute_ist: 0,
}

/** GET: settings, how many customers can be wished, and the last runs. */
export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const [{ data: settings }, { data: runs }, { count: eligible }] = await Promise.all([
      supabase.from('birthday_wish_settings').select('*').eq('account_id', accountId).maybeSingle(),
      supabase
        .from('birthday_wish_runs')
        .select('*')
        .eq('account_id', accountId)
        .order('created_at', { ascending: false })
        .limit(10),
      supabase
        .from('contacts')
        .select('id', { count: 'exact', head: true })
        .eq('account_id', accountId)
        .eq('marketing_opt_in', true)
        .or('birth_date.not.is.null,birth_month.not.is.null'),
    ])
    return NextResponse.json({
      settings: settings ?? { account_id: accountId, ...DEFAULTS },
      eligible: eligible ?? 0,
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

    const sendHour = intInRange(body.send_hour_ist, 6, 21)
    const sendMinute = intInRange(body.send_minute_ist ?? 0, 0, 59)
    const templateName =
      typeof body.template_name === 'string' && body.template_name.trim()
        ? body.template_name.trim()
        : null
    const templateLanguage =
      typeof body.template_language === 'string' && body.template_language.trim()
        ? body.template_language.trim()
        : 'en'

    if (sendHour == null) {
      return NextResponse.json({ error: 'Send hour must be between 6 and 21' }, { status: 400 })
    }
    if (sendMinute == null) {
      return NextResponse.json({ error: 'Send minute must be between 0 and 59' }, { status: 400 })
    }
    if (body.enabled === true && !templateName) {
      return NextResponse.json(
        { error: 'Choose an approved template before turning birthday wishes on' },
        { status: 400 },
      )
    }

    const { data, error } = await supabase
      .from('birthday_wish_settings')
      .upsert(
        {
          account_id: accountId,
          enabled: body.enabled === true,
          template_name: templateName,
          template_language: templateLanguage,
          send_hour_ist: sendHour,
          send_minute_ist: sendMinute,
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
