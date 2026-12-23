'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Cake, ChevronLeft, ChevronRight, Heart, Loader2, MessageSquare, Search, Send } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { useCan } from '@/hooks/use-can';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { istParts } from '@/lib/gold-alerts/plan';
import { birthdayMonthDay } from '@/lib/birthday-wishes/plan';
import {
  RANGE_LABELS,
  buildOccasionRows,
  daysLabel,
  type OccasionContact,
  type OccasionRange,
  type OccasionRow,
} from '@/lib/occasions/plan';
import { BROADCAST_PREFILL_KEY } from '@/lib/occasions/prefill';

const PAGE_SIZE = 25;
const FETCH_PAGE = 1000;
const RANGES: OccasionRange[] = ['today', 'week', 'month', 'next_month'];

type KindFilter = 'all' | 'birthday' | 'anniversary';

// The shared checkbox is an inline span and collapses to a sliver in a table cell.
const CHECKBOX_FIX = 'flex items-center justify-center';

function formatDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

/**
 * Occasions: who has a birthday or anniversary coming up, so the shop
 * can wish them or send an offer. Customers with a wish already sent this
 * year are marked, and a group can be sent straight to a broadcast.
 */
export default function OccasionsPage() {
  const router = useRouter();
  const { profileLoading } = useAuth();
  const canSee = useCan('send-messages');

  const [contacts, setContacts] = useState<OccasionContact[]>([]);
  const [wished, setWished] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState<OccasionRange>('week');
  const [kind, setKind] = useState<KindFilter>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [chatIds, setChatIds] = useState<Record<string, string>>({});

  const today = useMemo(() => istParts().date, []);

  const load = useCallback(async () => {
    const supabase = createClient();
    setLoading(true);
    const all: OccasionContact[] = [];
    for (let from = 0; ; from += FETCH_PAGE) {
      const { data, error } = await supabase
        .from('contacts')
        .select(
          'id, name, phone, marketing_opt_in, birth_month, birth_day, birth_date, birth_year, anniversary_date',
        )
        .or('birth_date.not.is.null,birth_month.not.is.null,anniversary_date.not.is.null')
        .order('id')
        .range(from, from + FETCH_PAGE - 1);
      if (error) {
        toast.error('Could not load occasions');
        break;
      }
      all.push(...((data ?? []) as OccasionContact[]));
      if ((data ?? []).length < FETCH_PAGE) break;
    }
    setContacts(all);

    const { data: sent } = await supabase
      .from('birthday_wish_sent')
      .select('contact_id')
      .eq('wish_year', Number(today.slice(0, 4)))
      .limit(5000);
    setWished(new Set((sent ?? []).map((r) => r.contact_id as string)));
    setLoading(false);
  }, [today]);

  useEffect(() => {
    if (canSee) void load();
  }, [canSee, load]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return buildOccasionRows(contacts, today, range, birthdayMonthDay).filter(
      (r) =>
        (kind === 'all' || r.kind === kind) &&
        (!q || (r.name ?? '').toLowerCase().includes(q) || r.phone.includes(q)),
    );
  }, [contacts, today, range, kind, search]);

  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const visible = rows.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  // Find each visible customer's latest chat, for the "Open chat" link.
  const visibleContactIds = visible.map((r) => r.contactId).join(',');
  useEffect(() => {
    const ids = visibleContactIds ? visibleContactIds.split(',') : [];
    if (ids.length === 0) return;
    let cancelled = false;
    void (async () => {
      const { data } = await createClient()
        .from('conversations')
        .select('id, contact_id, last_message_at')
        .in('contact_id', ids)
        .order('last_message_at', { ascending: false, nullsFirst: false });
      if (cancelled) return;
      const map: Record<string, string> = {};
      for (const c of data ?? []) map[c.contact_id as string] ??= c.id as string;
      setChatIds((prev) => ({ ...prev, ...map }));
    })();
    return () => {
      cancelled = true;
    };
  }, [visibleContactIds]);

  const selectedRows = rows.filter((r) => selected.has(r.contactId));
  const allSelected = rows.length > 0 && rows.every((r) => selected.has(r.contactId));
  const notOptedIn = selectedRows.filter((r) => !r.optedIn).length;

  function toggle(contactId: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(contactId)) next.delete(contactId);
      else next.add(contactId);
      return next;
    });
  }

  function toggleAll() {
    setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.contactId)));
  }

  function sendToSelected() {
    const seen = new Set<string>();
    const csvContacts = selectedRows
      .filter((r) => !seen.has(r.contactId) && seen.add(r.contactId))
      .map((r) => ({ phone: r.phone, name: r.name ?? undefined }));
    sessionStorage.setItem(BROADCAST_PREFILL_KEY, JSON.stringify({ csvContacts }));
    router.push('/broadcasts/new');
  }

  if (profileLoading) {
    return <Loader2 className="size-5 animate-spin text-primary" />;
  }
  if (!canSee) {
    return (
      <div className="space-y-2">
        <h1 className="text-2xl font-bold text-foreground">Occasions</h1>
        <p className="text-sm text-muted-foreground">
          Customer birthdays and anniversaries are only visible to team members who can message
          customers. Ask an admin for access.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-foreground">
            <Cake className="size-6 text-primary" />
            Occasions
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Customer birthdays and anniversaries. Pick a group to send them a wish or an offer.
          </p>
        </div>
        {selected.size > 0 && (
          <div className="flex items-center gap-3">
            <div className="text-right text-xs text-muted-foreground">
              <p className="font-medium text-foreground">{selected.size} selected</p>
              {notOptedIn > 0 && (
                <p>{notOptedIn} have not agreed to offers and will be skipped</p>
              )}
            </div>
            <Button onClick={sendToSelected}>
              <Send className="size-4" />
              Send a message
            </Button>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <Tabs
          value={range}
          onValueChange={(v) => {
            setRange(v as OccasionRange);
            setPage(0);
          }}
        >
          <TabsList>
            {RANGES.map((r) => (
              <TabsTrigger key={r} value={r}>
                {RANGE_LABELS[r]}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="flex gap-1">
            {(['all', 'birthday', 'anniversary'] as KindFilter[]).map((k) => (
              <Button
                key={k}
                size="sm"
                variant={kind === k ? 'default' : 'outline'}
                onClick={() => {
                  setKind(k);
                  setPage(0);
                }}
              >
                {k === 'all' ? 'All' : k === 'birthday' ? 'Birthdays' : 'Anniversaries'}
              </Button>
            ))}
          </div>
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
              placeholder="Search name or phone…"
              className="w-full pl-8 sm:w-64"
            />
          </div>
        </div>
      </div>

      <div className="rounded-lg border border-border bg-card">
        {loading ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 className="size-5 animate-spin text-primary" />
          </div>
        ) : rows.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <p className="text-sm font-medium text-foreground">
              No occasions {range === 'today' ? 'today' : `in ${RANGE_LABELS[range].toLowerCase()}`}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              Birthdays come from customers who share them in the WhatsApp bot, or that your team
              adds on a contact.
            </p>
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="border-border hover:bg-transparent">
                <TableHead className="w-10">
                  <Checkbox
                    className={CHECKBOX_FIX}
                    checked={allSelected}
                    onCheckedChange={toggleAll}
                    aria-label="Select all"
                  />
                </TableHead>
                <TableHead className="text-muted-foreground">Customer</TableHead>
                <TableHead className="text-muted-foreground">Occasion</TableHead>
                <TableHead className="text-muted-foreground">Date</TableHead>
                <TableHead className="hidden text-muted-foreground md:table-cell">Offers</TableHead>
                <TableHead className="hidden text-muted-foreground md:table-cell">Wish</TableHead>
                <TableHead className="w-24" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((r) => (
                <OccasionLine
                  key={r.key}
                  row={r}
                  selected={selected.has(r.contactId)}
                  wished={r.kind === 'birthday' && wished.has(r.contactId)}
                  chatId={chatIds[r.contactId]}
                  onToggle={() => toggle(r.contactId)}
                />
              ))}
            </TableBody>
          </Table>
        )}
      </div>

      {rows.length > PAGE_SIZE && (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span>
            {safePage * PAGE_SIZE + 1}–{Math.min((safePage + 1) * PAGE_SIZE, rows.length)} of {rows.length}
          </span>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>
              <ChevronLeft className="size-4" />
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={safePage >= pageCount - 1}
              onClick={() => setPage(safePage + 1)}
            >
              <ChevronRight className="size-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function OccasionLine({
  row,
  selected,
  wished,
  chatId,
  onToggle,
}: {
  row: OccasionRow;
  selected: boolean;
  wished: boolean;
  chatId?: string;
  onToggle: () => void;
}) {
  const isBirthday = row.kind === 'birthday';
  return (
    <TableRow className="border-border">
      <TableCell>
        <Checkbox
          className={CHECKBOX_FIX}
          checked={selected}
          onCheckedChange={onToggle}
          aria-label={`Select ${row.name ?? row.phone}`}
        />
      </TableCell>
      <TableCell>
        <div className="font-medium text-foreground">{row.name || row.phone}</div>
        {row.name && <div className="text-xs text-muted-foreground">{row.phone}</div>}
      </TableCell>
      <TableCell>
        <span className="inline-flex items-center gap-1.5 text-sm text-foreground">
          {isBirthday ? (
            <Cake className="size-4 text-primary" />
          ) : (
            <Heart className="size-4 text-pink-500" />
          )}
          {isBirthday ? 'Birthday' : 'Anniversary'}
          {row.turning != null && (
            <span className="text-xs text-muted-foreground">
              · {isBirthday ? `turns ${row.turning}` : `${row.turning} years`}
            </span>
          )}
        </span>
      </TableCell>
      <TableCell>
        <div className="text-sm text-foreground">{formatDate(row.date)}</div>
        <div className="text-xs text-muted-foreground">{daysLabel(row.days)}</div>
      </TableCell>
      <TableCell className="hidden md:table-cell">
        {row.optedIn ? (
          <Badge variant="secondary">Agreed</Badge>
        ) : (
          <Badge variant="outline" className="text-muted-foreground">
            Not agreed
          </Badge>
        )}
      </TableCell>
      <TableCell className="hidden text-sm text-muted-foreground md:table-cell">
        {isBirthday ? (wished ? 'Sent this year' : '—') : ''}
      </TableCell>
      <TableCell className="text-right">
        {chatId && (
          <Link
            href={`/inbox?c=${encodeURIComponent(chatId)}`}
            className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
          >
            <MessageSquare className="size-3.5" />
            Chat
          </Link>
        )}
      </TableCell>
    </TableRow>
  );
}
