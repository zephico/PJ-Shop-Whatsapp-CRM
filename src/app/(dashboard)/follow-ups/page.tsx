'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { CalendarCheck, Check, Clock, Loader2, MessageSquare, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { useAuth } from '@/hooks/use-auth'
import { useCan } from '@/hooks/use-can'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { followUpBucket, type FollowUpRow, type SnoozePreset } from '@/lib/follow-ups/plan'
import { FollowUpDialog, type TeamMember } from '@/components/follow-ups/follow-up-dialog'
import { AutoRuleCard } from '@/components/follow-ups/auto-rule-card'

interface Item extends FollowUpRow {
  contact_name: string | null
  contact_phone: string | null
  assignee_name: string | null
}

type Tab = 'overdue' | 'today' | 'upcoming' | 'done'
const TABS: { id: Tab; label: string }[] = [
  { id: 'overdue', label: 'Overdue' },
  { id: 'today', label: 'Today' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'done', label: 'Done' },
]
const SNOOZES: { preset: SnoozePreset; label: string }[] = [
  { preset: '1h', label: '1 hour' },
  { preset: 'tomorrow', label: 'Tomorrow 10 AM' },
  { preset: '3d', label: '3 days' },
  { preset: '1w', label: '1 week' },
]
const REFRESH_MS = 60_000

function formatDue(iso: string): string {
  return new Date(iso).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  })
}

export default function FollowUpsPage() {
  const { user, accountId, accountRole } = useAuth()
  const canEdit = useCan('send-messages')
  const canAdmin = useCan('edit-settings')
  const [open, setOpen] = useState<Item[]>([])
  const [done, setDone] = useState<Item[]>([])
  const [members, setMembers] = useState<TeamMember[]>([])
  const [tab, setTab] = useState<Tab>('today')
  const [scope, setScope] = useState<'mine' | 'all'>('mine')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [snoozeFor, setSnoozeFor] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const [o, d] = await Promise.all([
        fetch(`/api/follow-ups?status=open&scope=${scope}`).then((r) => r.json()),
        fetch(`/api/follow-ups?status=done&scope=${scope}`).then((r) => r.json()),
      ])
      setOpen(o.follow_ups ?? [])
      setDone(d.follow_ups ?? [])
    } finally {
      setLoading(false)
    }
  }, [scope])

  useEffect(() => {
    setLoading(true)
    load()
    const t = setInterval(load, REFRESH_MS)
    return () => clearInterval(t)
  }, [load])

  useEffect(() => {
    if (!accountId) return
    createClient()
      .from('profiles')
      .select('user_id, full_name')
      .eq('account_id', accountId)
      .then(({ data }) => setMembers((data ?? []) as TeamMember[]))
  }, [accountId])

  const buckets = useMemo(() => {
    const now = Date.now()
    const out: Record<Tab, Item[]> = { overdue: [], today: [], upcoming: [], done }
    for (const f of open) out[followUpBucket(f, now) as Exclude<Tab, 'done'>].push(f)
    return out
  }, [open, done])

  // Open on the most urgent tab that has something in it.
  const [picked, setPicked] = useState(false)
  useEffect(() => {
    if (loading || picked) return
    setPicked(true)
    if (buckets.overdue.length > 0) setTab('overdue')
    else if (buckets.today.length === 0 && buckets.upcoming.length > 0) setTab('upcoming')
  }, [loading, picked, buckets])

  async function act(id: string, body: Record<string, unknown>, success: string) {
    setBusy(id)
    setSnoozeFor(null)
    try {
      const res = await fetch(`/api/follow-ups/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || 'Something went wrong')
      toast.success(success)
      await load()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Something went wrong')
    } finally {
      setBusy(null)
    }
  }

  async function remove(id: string) {
    if (!window.confirm('Delete this follow-up?')) return
    setBusy(id)
    try {
      const res = await fetch(`/api/follow-ups/${id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not delete')
      await load()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete')
    } finally {
      setBusy(null)
    }
  }

  const rows = buckets[tab]

  return (
    <div className="mx-auto w-full max-w-4xl space-y-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-semibold">
            <CalendarCheck className="size-5 text-primary" /> Follow-ups
          </h1>
          <p className="text-sm text-muted-foreground">
            Customers your team still has to call or message, and when.
          </p>
        </div>
        {canEdit && (
          <Button onClick={() => setDialogOpen(true)}>
            <Plus className="size-4" /> New follow-up
          </Button>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-1 rounded-lg bg-muted p-1" role="tablist">
          {TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={cn(
                'rounded-md px-3 py-1 text-sm transition-colors',
                tab === t.id ? 'bg-background font-medium shadow-sm' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {t.label}
              {t.id !== 'done' && buckets[t.id].length > 0 && (
                <span
                  className={cn(
                    'ml-1.5 rounded-full px-1.5 text-xs',
                    t.id === 'overdue' ? 'bg-destructive/15 text-destructive' : 'bg-primary/15 text-primary',
                  )}
                >
                  {buckets[t.id].length}
                </span>
              )}
            </button>
          ))}
        </div>
        <div className="flex gap-1 rounded-lg bg-muted p-1 text-sm">
          {(['mine', 'all'] as const).map((s) => (
            <button
              key={s}
              onClick={() => setScope(s)}
              className={cn(
                'rounded-md px-3 py-1 transition-colors',
                scope === s ? 'bg-background font-medium shadow-sm' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {s === 'mine' ? 'Mine' : 'Everyone'}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="flex justify-center py-12 text-muted-foreground">
          <Loader2 className="size-5 animate-spin" />
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border py-12 text-center text-sm text-muted-foreground">
          {tab === 'done' ? 'Nothing completed yet.' : `No ${tab} follow-ups${scope === 'mine' ? ' for you' : ''}.`}
        </div>
      ) : (
        <ul className="space-y-2">
          {rows.map((f) => {
            const isBusy = busy === f.id
            return (
              <li key={f.id} className="rounded-xl border border-border bg-card p-3.5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="font-medium">{f.contact_name || 'Unnamed customer'}</span>
                      <span className="text-sm text-muted-foreground">{f.contact_phone}</span>
                      {f.source === 'auto_interested' && (
                        <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary">Automatic</span>
                      )}
                    </div>
                    {f.note && <p className="mt-1 text-sm text-muted-foreground">{f.note}</p>}
                    <p className="mt-1.5 flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
                      <span className={cn('flex items-center gap-1', tab === 'overdue' && 'font-medium text-destructive')}>
                        <Clock className="size-3" />
                        {tab === 'done' && f.completed_at ? `Done ${formatDue(f.completed_at)}` : `Due ${formatDue(f.due_at)}`}
                      </span>
                      <span>{f.assigned_to ? (f.assigned_to === user?.id ? 'You' : (f.assignee_name ?? 'Team member')) : 'Unassigned'}</span>
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {f.conversation_id && (
                      <Link
                        href={`/inbox?c=${encodeURIComponent(f.conversation_id)}`}
                        className="inline-flex h-7 items-center gap-1 rounded-lg border border-border px-2.5 text-[0.8rem] hover:bg-muted"
                      >
                        <MessageSquare className="size-3.5" /> Chat
                      </Link>
                    )}
                    {canEdit && tab !== 'done' && (
                      <>
                        <Button size="sm" disabled={isBusy} onClick={() => act(f.id, { action: 'done' }, 'Marked done')}>
                          <Check className="size-3.5" /> Done
                        </Button>
                        <div className="relative">
                          <Button size="sm" variant="outline" disabled={isBusy} onClick={() => setSnoozeFor(snoozeFor === f.id ? null : f.id)}>
                            Snooze
                          </Button>
                          {snoozeFor === f.id && (
                            <div className="absolute right-0 z-10 mt-1 w-40 overflow-hidden rounded-lg border border-border bg-popover shadow-md">
                              {SNOOZES.map((s) => (
                                <button
                                  key={s.preset}
                                  className="block w-full px-3 py-1.5 text-left text-sm hover:bg-muted"
                                  onClick={() => act(f.id, { action: 'snooze', preset: s.preset }, 'Snoozed')}
                                >
                                  {s.label}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      </>
                    )}
                    {canEdit && tab === 'done' && (
                      <Button size="sm" variant="outline" disabled={isBusy} onClick={() => act(f.id, { action: 'reopen' }, 'Reopened')}>
                        <RotateCcw className="size-3.5" /> Reopen
                      </Button>
                    )}
                    {canEdit && (
                      <Button size="icon-sm" variant="ghost" disabled={isBusy} onClick={() => remove(f.id)} aria-label="Delete follow-up">
                        <Trash2 className="size-3.5" />
                      </Button>
                    )}
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      <AutoRuleCard canEdit={canAdmin && accountRole !== 'viewer'} />

      <FollowUpDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        members={members}
        currentUserId={user?.id ?? null}
        onCreated={load}
      />
    </div>
  )
}
