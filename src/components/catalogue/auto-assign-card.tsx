'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'

interface Settings {
  autoAssign: boolean
  pool: { id: string; name: string }[]
}

/** Shows who product enquiries go to. Admins can switch auto-assign off. */
export function AutoAssignCard() {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    fetch('/api/catalogue/enquiry-settings')
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j && setSettings(j as Settings))
      .catch(() => {})
  }, [])

  if (!settings) return null

  async function toggle(next: boolean) {
    setSaving(true)
    const res = await fetch('/api/catalogue/enquiry-settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ autoAssign: next }),
    })
    setSaving(false)
    if (!res.ok) {
      toast.error(res.status === 403 ? 'Only admins can change this.' : 'Could not save.')
      return
    }
    setSettings((s) => (s ? { ...s, autoAssign: next } : s))
    toast.success(next ? 'Enquiries will be auto-assigned' : 'Auto-assign is off')
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm">
      <p className="text-muted-foreground">
        When a customer asks about a product, it is marked here and the chat goes to the next staff member in turn
        {settings.pool.length > 0 && <> ({settings.pool.map((p) => p.name).join(', ')})</>}.
      </p>
      <label className="flex items-center gap-1.5">
        <input type="checkbox" className="size-4 accent-primary" checked={settings.autoAssign} disabled={saving} onChange={(e) => toggle(e.target.checked)} />
        Auto-assign
      </label>
    </div>
  )
}
