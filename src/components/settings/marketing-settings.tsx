"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Coins, FileUp, Gauge, Loader2, Send, ShieldCheck } from "lucide-react";

import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { SettingsPanelHead } from "./settings-panel-head";
import { ALERT_RATE_SLOTS, SUGGESTED_GOLD_ALERT_TEMPLATE } from "@/lib/gold-alerts/plan";
import {
  parsePurchaseCsv,
  type ParsedPurchaseRow,
} from "@/lib/purchases/parse-purchase-csv";

/**
 * WhatsApp requirements doc #03 / #05 / #08:
 *   - monthly marketing message limit per customer,
 *   - gold / silver rate alert settings,
 *   - purchase import from the billing system's CSV export.
 */
export function MarketingSettings() {
  return (
    <section className="max-w-3xl space-y-6 animate-in fade-in-50 duration-200">
      <SettingsPanelHead
        title="Marketing & alerts"
        description="Opt-in rules for marketing broadcasts, gold rate alerts, and purchase history for customer segments."
      />
      <MarketingCapCard />
      <GoldAlertsCard />
      <PurchaseImportCard />
    </section>
  );
}

const selectClass =
  "h-9 w-full rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary disabled:cursor-not-allowed disabled:opacity-60";

function MarketingCapCard() {
  const supabase = createClient();
  const { accountId, canEditSettings } = useAuth();
  const [cap, setCap] = useState<number | null>(null);
  const [saved, setSaved] = useState<number | null>(null);
  const [optedIn, setOptedIn] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!accountId) return;
    void (async () => {
      const [{ data }, { count }] = await Promise.all([
        supabase.from("accounts").select("marketing_monthly_cap").eq("id", accountId).maybeSingle(),
        supabase
          .from("contacts")
          .select("id", { count: "exact", head: true })
          .eq("marketing_opt_in", true),
      ]);
      const value = (data?.marketing_monthly_cap as number | undefined) ?? 4;
      setCap(value);
      setSaved(value);
      setOptedIn(count ?? 0);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId]);

  async function save() {
    if (!accountId || cap == null) return;
    setSaving(true);
    const { error } = await supabase
      .from("accounts")
      .update({ marketing_monthly_cap: cap })
      .eq("id", accountId);
    setSaving(false);
    if (error) {
      toast.error("Failed to save the limit");
      return;
    }
    setSaved(cap);
    toast.success("Monthly limit updated");
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-foreground">
          <ShieldCheck className="size-4 text-primary" />
          Marketing consent
        </CardTitle>
        <CardDescription className="text-muted-foreground">
          Marketing templates go only to customers who opted in: from the bot&apos;s
          one-time question, a gold alert signup, or staff on the contact page.
          Customers can reply STOP at any time.
          {optedIn != null && (
            <>
              {" "}
              <span className="font-medium text-foreground">
                {optedIn.toLocaleString()} contacts
              </span>{" "}
              have opted in.
            </>
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-2 sm:max-w-xs">
          <Label className="text-muted-foreground">
            Max marketing messages per customer (rolling 30 days)
          </Label>
          <Input
            type="number"
            min={0}
            max={60}
            value={cap ?? ""}
            disabled={!canEditSettings || cap == null}
            onChange={(e) => setCap(Math.max(0, Math.min(60, Number(e.target.value) || 0)))}
          />
          <p className="text-xs text-muted-foreground">
            Recommended 2–4. Gold rate alerts do not count toward this limit.
          </p>
        </div>
        {canEditSettings && (
          <Button onClick={save} disabled={saving || cap === saved}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : "Save"}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

interface GoldSettings {
  enabled: boolean;
  template_name: string | null;
  template_language: string;
  big_move_threshold: number;
  send_hour_ist: number;
  weekly_day: number;
}

interface AlertRun {
  id: string;
  kind: string;
  rate_22k: number | null;
  recipients: number;
  sent: number;
  failed: number;
  error: string | null;
  created_at: string;
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function GoldAlertsCard() {
  const supabase = createClient();
  const { canEditSettings } = useAuth();
  const [settings, setSettings] = useState<GoldSettings | null>(null);
  const [subscribers, setSubscribers] = useState({ daily: 0, weekly: 0, big_move: 0 });
  const [runs, setRuns] = useState<AlertRun[]>([]);
  const [templates, setTemplates] = useState<{ name: string; language: string; status: string | null }[]>([]);
  const [saving, setSaving] = useState(false);
  const [testPhone, setTestPhone] = useState("");
  const [testing, setTesting] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/gold-rates/alerts/settings");
    if (!res.ok) return;
    const data = await res.json();
    setSettings({ ...data.settings, big_move_threshold: Number(data.settings.big_move_threshold) });
    setSubscribers(data.subscribers);
    setRuns(data.runs);
  }, []);

  useEffect(() => {
    void load();
    void (async () => {
      const { data } = await supabase
        .from("message_templates")
        .select("name, language, status, category")
        .order("name");
      setTemplates(
        (data ?? [])
          .filter((t) => String(t.category ?? "").toLowerCase() === "marketing")
          .map((t) => ({ name: t.name, language: t.language ?? "en", status: t.status ?? null })),
      );
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  function patch(p: Partial<GoldSettings>) {
    setSettings((s) => (s ? { ...s, ...p } : s));
  }

  async function save() {
    if (!settings) return;
    setSaving(true);
    const res = await fetch("/api/gold-rates/alerts/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(settings),
    });
    const data = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) {
      toast.error(data.error ?? "Failed to save gold alert settings");
      return;
    }
    toast.success("Gold alert settings saved");
    void load();
  }

  async function sendTest() {
    setTesting(true);
    const res = await fetch("/api/gold-rates/alerts/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone: testPhone }),
    });
    const data = await res.json().catch(() => ({}));
    setTesting(false);
    if (!res.ok) {
      toast.error(data.error ?? "Test send failed");
    } else {
      toast.success("Test alert sent");
    }
    void load();
  }

  const templateKey = settings?.template_name
    ? `${settings.template_name}|${settings.template_language}`
    : "";
  const disabled = !canEditSettings || !settings;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-foreground">
          <Coins className="size-4 text-primary" />
          Gold & silver rate alerts
        </CardTitle>
        <CardDescription className="text-muted-foreground">
          After a customer checks &quot;Today&apos;s Rate&quot; in the bot, it offers
          alerts: daily, weekly, or only on big moves in 22K. Subscribers:{" "}
          <span className="font-medium text-foreground">
            {subscribers.daily} daily · {subscribers.weekly} weekly · {subscribers.big_move} big-move
          </span>
          .
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {!settings ? (
          <Loader2 className="size-4 animate-spin text-primary" />
        ) : (
          <>
            <div className="flex items-center gap-3">
              <Switch
                checked={settings.enabled}
                disabled={disabled}
                onCheckedChange={(checked) => patch({ enabled: checked })}
              />
              <span className="text-sm text-foreground">
                {settings.enabled ? "Alerts are on" : "Alerts are off"}
              </span>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-2 sm:col-span-2">
                <Label className="text-muted-foreground">Alert template (Marketing, approved)</Label>
                <select
                  className={selectClass}
                  disabled={disabled}
                  value={templateKey}
                  onChange={(e) => {
                    const [name, language] = e.target.value.split("|");
                    patch({ template_name: name || null, template_language: language || "en" });
                  }}
                >
                  <option value="">Choose a template…</option>
                  {templates.map((t) => (
                    <option key={`${t.name}|${t.language}`} value={`${t.name}|${t.language}`}>
                      {t.name} ({t.language}){t.status && t.status.toUpperCase() !== "APPROVED" ? ` — ${t.status}` : ""}
                    </option>
                  ))}
                </select>
                <details className="text-xs text-muted-foreground">
                  <summary className="cursor-pointer">Suggested template to submit to Meta</summary>
                  <div className="mt-2 space-y-1 rounded-lg border border-border bg-muted/50 p-3">
                    <p>
                      Name <code>{SUGGESTED_GOLD_ALERT_TEMPLATE.name}</code>, category Marketing,
                      quick-reply buttons: {SUGGESTED_GOLD_ALERT_TEMPLATE.buttons.join(", ")}.
                      Variables: {"{{1}}"} date, then {ALERT_RATE_SLOTS.map((r, i) => `{{${i + 2}}} ${r.label}`).join(", ")}.
                      Rates the feed does not have show as N/A. An older template with only
                      4 variables ({"{{1}}"} date, {"{{2}}"} 22K, {"{{3}}"} 24K, {"{{4}}"} silver) still works.
                    </p>
                    <pre className="whitespace-pre-wrap font-sans text-foreground">
                      {SUGGESTED_GOLD_ALERT_TEMPLATE.body}
                    </pre>
                  </div>
                </details>
              </div>
              <div className="grid gap-2">
                <Label className="text-muted-foreground">Big move threshold (₹/g, 22K)</Label>
                <Input
                  type="number"
                  min={1}
                  disabled={disabled}
                  value={settings.big_move_threshold}
                  onChange={(e) => patch({ big_move_threshold: Number(e.target.value) })}
                />
              </div>
              <div className="grid gap-2">
                <Label className="text-muted-foreground">Daily / weekly send time (IST)</Label>
                <select
                  className={selectClass}
                  disabled={disabled}
                  value={settings.send_hour_ist}
                  onChange={(e) => patch({ send_hour_ist: Number(e.target.value) })}
                >
                  {Array.from({ length: 16 }, (_, i) => i + 6).map((h) => (
                    <option key={h} value={h}>
                      {String(h).padStart(2, "0")}:00
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid gap-2">
                <Label className="text-muted-foreground">Weekly alert day</Label>
                <select
                  className={selectClass}
                  disabled={disabled}
                  value={settings.weekly_day}
                  onChange={(e) => patch({ weekly_day: Number(e.target.value) })}
                >
                  {WEEKDAYS.map((d, i) => (
                    <option key={d} value={i}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {canEditSettings && (
              <Button onClick={save} disabled={saving}>
                {saving ? <Loader2 className="size-4 animate-spin" /> : "Save"}
              </Button>
            )}

            {canEditSettings && (
              <div className="grid gap-2 border-t border-border pt-4 sm:max-w-md">
                <Label className="text-muted-foreground">Send a test alert to a contact</Label>
                <div className="flex gap-2">
                  <Input
                    placeholder="e.g. 9198XXXXXXXX"
                    value={testPhone}
                    onChange={(e) => setTestPhone(e.target.value)}
                  />
                  <Button
                    variant="outline"
                    onClick={sendTest}
                    disabled={testing || !testPhone.trim() || !settings.template_name}
                  >
                    {testing ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
                    Test
                  </Button>
                </div>
              </div>
            )}

            {runs.length > 0 && (
              <div className="border-t border-border pt-4">
                <p className="mb-2 flex items-center gap-1.5 text-sm font-medium text-foreground">
                  <Gauge className="size-4 text-primary" /> Recent runs
                </p>
                <ul className="space-y-1 text-xs text-muted-foreground">
                  {runs.map((r) => (
                    <li key={r.id}>
                      {new Date(r.created_at).toLocaleString("en-IN")} · {r.kind} · 22K{" "}
                      {r.rate_22k != null ? `₹${Number(r.rate_22k).toLocaleString("en-IN")}` : "—"} ·{" "}
                      {r.sent}/{r.recipients} sent
                      {r.failed > 0 && `, ${r.failed} failed`}
                      {r.error && <span className="text-red-500"> · {r.error}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

const IMPORT_BATCH = 500;

function PurchaseImportCard() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [parsed, setParsed] = useState<{
    fileName: string;
    rows: ParsedPurchaseRow[];
    errors: { line: number; message: string }[];
  } | null>(null);
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  async function onFile(file: File) {
    setResult(null);
    const text = await file.text();
    const r = parsePurchaseCsv(text);
    if (r.missingColumns.length > 0) {
      toast.error(`Missing column(s): ${r.missingColumns.join(", ")}`);
      setParsed(null);
      return;
    }
    setParsed({ fileName: file.name, rows: r.rows, errors: r.errors });
  }

  async function runImport() {
    if (!parsed) return;
    setImporting(true);
    const totals = { imported: 0, contactsCreated: 0, contactsUpdated: 0 };
    try {
      for (let i = 0; i < parsed.rows.length; i += IMPORT_BATCH) {
        const res = await fetch("/api/purchases/import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ rows: parsed.rows.slice(i, i + IMPORT_BATCH) }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error ?? "Import failed");
        totals.imported += data.imported ?? 0;
        totals.contactsCreated += data.contactsCreated ?? 0;
        totals.contactsUpdated += data.contactsUpdated ?? 0;
      }
      const msg = `Imported ${totals.imported} purchases for ${totals.contactsUpdated} customers (${totals.contactsCreated} new contacts).`;
      setResult(msg);
      toast.success("Purchases imported");
      setParsed(null);
      if (fileRef.current) fileRef.current.value = "";
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Import failed");
    } finally {
      setImporting(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-foreground">
          <FileUp className="size-4 text-primary" />
          Import purchases from billing
        </CardTitle>
        <CardDescription className="text-muted-foreground">
          Upload the CSV export from your billing software. Needed columns: phone
          / mobile, invoice or bill number, date, amount. Optional: customer
          name, category, items. Customers are matched by phone; re-importing
          the same invoices updates them instead of double-counting.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Input
          ref={fileRef}
          type="file"
          accept=".csv,text/csv"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void onFile(f);
          }}
        />
        {parsed && (
          <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-3 text-sm">
            <p className="text-foreground">
              <span className="font-medium">{parsed.fileName}</span>:{" "}
              {parsed.rows.length.toLocaleString()} valid rows
              {parsed.errors.length > 0 && `, ${parsed.errors.length} skipped`}
            </p>
            {parsed.errors.length > 0 && (
              <ul className="max-h-32 overflow-auto text-xs text-muted-foreground">
                {parsed.errors.slice(0, 50).map((e) => (
                  <li key={e.line}>
                    Line {e.line}: {e.message}
                  </li>
                ))}
              </ul>
            )}
            <Button onClick={runImport} disabled={importing || parsed.rows.length === 0}>
              {importing ? <Loader2 className="size-4 animate-spin" /> : "Import"}
            </Button>
          </div>
        )}
        {result && <p className="text-sm text-foreground">{result}</p>}
      </CardContent>
    </Card>
  );
}
