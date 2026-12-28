'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'

/** Admin switch for the automatic "Interested but not purchased" rule. */
export function AutoRuleCard({ canEdit }: { canEdit: boolean }) {
  const [enabled, setEnabled] = useState(false)
  const [hours, setHours] = useState('24')
  const [loaded, setLoaded] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    fetch('/api/follow-ups/settings')
      .then((r) => r.json())
      .then((j) => {
        if (j.settings) {
          setEnabled(Boolean(j.settings.auto_interested_enabled))
          setHours(String(j.settings.auto_due_hours))
        }
      })
      .finally(() => setLoaded(true))
  }, [])

  async function save() {
    setSaving(true)
    try {
      const res = await fetch('/api/follow-ups/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ auto_interested_enabled: enabled, auto_due_hours: Number(hours) }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || 'Could not save')
      toast.success('Saved')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold">Automatic follow-ups</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            When a customer is tagged <b>Interested but not purchased</b>, add a follow-up for the executive their chat is
            assigned to. Added once per customer.
          </p>
        </div>
        <Switch checked={enabled} onCheckedChange={setEnabled} disabled={!canEdit || !loaded} aria-label="Automatic follow-ups" />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">Due</span>
        <Input
          className="w-20"
          type="number"
          min={1}
          max={720}
          value={hours}
          onChange={(e) => setHours(e.target.value)}
          disabled={!canEdit || !loaded}
          aria-label="Hours until due"
        />
        <span className="text-muted-foreground">hours after the tag appears</span>
        {canEdit && (
          <Button size="sm" className="ml-auto" onClick={save} disabled={saving || !loaded}>
            {saving && <Loader2 className="size-3.5 animate-spin" />}
            Save
          </Button>
        )}
      </div>
      {!canEdit && <p className="mt-2 text-xs text-muted-foreground">Only admins can change this.</p>}
    </div>
  )
}
