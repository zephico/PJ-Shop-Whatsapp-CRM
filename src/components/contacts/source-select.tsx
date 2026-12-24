'use client';

import { SOURCE_OPTIONS, sourceLabel } from '@/lib/source-tracking/sources';

const selectClass =
  'h-9 w-full rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary';

const GROUPS: { id: 'online' | 'offline' | 'unknown'; label: string }[] = [
  { id: 'online', label: 'Online' },
  { id: 'offline', label: 'Offline' },
  { id: 'unknown', label: 'Other' },
];

/** Drop-down of where a customer came from. Empty value = unknown. */
export function SourceSelect({
  value,
  onChange,
  id,
}: {
  value: string;
  onChange: (value: string) => void;
  id?: string;
}) {
  const listed = SOURCE_OPTIONS.some((o) => o.key === value);
  return (
    <select id={id} className={selectClass} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Unknown</option>
      {/* A source recorded automatically that is not in the list (for example a custom utm_source). */}
      {value && !listed && <option value={value}>{sourceLabel(value)}</option>}
      {GROUPS.map((g) => (
        <optgroup key={g.id} label={g.label}>
          {SOURCE_OPTIONS.filter((o) => o.group === g.id).map((o) => (
            <option key={o.key} value={o.key}>
              {o.label}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}
