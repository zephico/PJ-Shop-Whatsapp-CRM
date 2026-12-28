'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Loader2, Search } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

export interface TeamMember {
  user_id: string
  full_name: string | null
}

interface ContactHit {
  id: string
  name: string | null
  phone: string
}

/** `datetime-local` value for tomorrow, 10:00 in the browser's time zone. */
function defaultDue(): string {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  d.setHours(10, 0, 0, 0)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const SELECT_CLASS =
  'h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30'

export function FollowUpDialog({
  open,
  onOpenChange,
  members,
  currentUserId,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  members: TeamMember[]
  currentUserId: string | null
  onCreated: () => void
}) {
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<ContactHit[]>([])
  const [contact, setContact] = useState<ContactHit | null>(null)
  const [assignee, setAssignee] = useState('')
  const [due, setDue] = useState(defaultDue)
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)

  // Start fresh each time the dialog opens, owned by the person creating it.
  useEffect(() => {
    if (!open) return
    setQuery('')
    setHits([])
    setContact(null)
    setAssignee(currentUserId ?? '')
    setDue(defaultDue())
    setNote('')
  }, [open, currentUserId])

  // Customer search by name or phone.
  useEffect(() => {
    const q = query.replace(/[,()%*]/g, ' ').trim()
    if (contact || q.length < 2) {
      setHits([])
      return
    }
    const handle = setTimeout(async () => {
      const { data } = await createClient()
        .from('contacts')
        .select('id, name, phone')
        .or(`name.ilike.%${q}%,phone.ilike.%${q}%`)
        .limit(6)
      setHits((data ?? []) as ContactHit[])
    }, 250)
    return () => clearTimeout(handle)
  }, [query, contact])

  async function save() {
    if (!contact) return toast.error('Choose a customer first')
    const dueMs = new Date(due).getTime()
    if (!Number.isFinite(dueMs)) return toast.error('Pick a date and time')
    setSaving(true)
    try {
      const res = await fetch('/api/follow-ups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contact_id: contact.id,
          assigned_to: assignee || null,
          due_at: new Date(dueMs).toISOString(),
          note,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || 'Could not save the follow-up')
      toast.success('Follow-up added')
      onOpenChange(false)
      onCreated()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save the follow-up')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New follow-up</DialogTitle>
          <DialogDescription>
            The person you pick gets a notification when it is due.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="fu-customer">Customer</Label>
            {contact ? (
              <div className="flex items-center justify-between rounded-lg border border-input px-2.5 py-1.5 text-sm">
                <span>
                  {contact.name || 'Unnamed'} <span className="text-muted-foreground">· {contact.phone}</span>
                </span>
                <button
                  type="button"
                  className="text-xs text-primary hover:underline"
                  onClick={() => {
                    setContact(null)
                    setQuery('')
                  }}
                >
                  Change
                </button>
              </div>
            ) : (
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 size-4 text-muted-foreground" />
                <Input
                  id="fu-customer"
                  className="pl-8"
                  placeholder="Search by name or phone"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  autoComplete="off"
                />
                {hits.length > 0 && (
                  <ul className="absolute z-10 mt-1 w-full overflow-hidden rounded-lg border border-border bg-popover shadow-md">
                    {hits.map((h) => (
                      <li key={h.id}>
                        <button
                          type="button"
                          className="flex w-full items-center justify-between px-2.5 py-1.5 text-left text-sm hover:bg-muted"
                          onClick={() => {
                            setContact(h)
                            setHits([])
                          }}
                        >
                          <span>{h.name || 'Unnamed'}</span>
                          <span className="text-xs text-muted-foreground">{h.phone}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="fu-due">Due</Label>
              <Input id="fu-due" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fu-owner">Assigned to</Label>
              <select id="fu-owner" className={SELECT_CLASS} value={assignee} onChange={(e) => setAssignee(e.target.value)}>
                <option value="">Nobody yet</option>
                {members.map((m) => (
                  <option key={m.user_id} value={m.user_id}>
                    {m.full_name || 'Team member'}
                    {m.user_id === currentUserId ? ' (me)' : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="fu-note">What to do</Label>
            <Textarea
              id="fu-note"
              rows={3}
              maxLength={1000}
              placeholder="e.g. Call about the bridal set, share the price list"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving}>
            {saving && <Loader2 className="size-4 animate-spin" />}
            Add follow-up
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
