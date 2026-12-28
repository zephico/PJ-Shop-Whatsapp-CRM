"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Cake, Coins, Copy, FileUp, Gauge, ImagePlus, Loader2, Megaphone, Send, ShieldCheck, Trash2 } from "lucide-react";

import { createClient } from "@/lib/supabase/client";
import { uploadAccountMedia, MEDIA_MAX_BYTES_BY_KIND } from "@/lib/storage/upload-media";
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
import { SourceLinksCard } from "./source-links-card";
import { ALERT_RATE_SLOTS, SUGGESTED_GOLD_ALERT_TEMPLATE } from "@/lib/gold-alerts/plan";
import { SUGGESTED_BIRTHDAY_TEMPLATE } from "@/lib/birthday-wishes/plan";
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
      <CampaignDesignsCard />
      <ShareRatesLinkCard />
      <BirthdayWishesCard />
      <SourceLinksCard />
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
  send_minute_ist: number;
  weekly_day: number;
  audience: "subscribers" | "all_opted_in";
  catalog_url: string | null;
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
  const [optedIn, setOptedIn] = useState(0);
  const [runs, setRuns] = useState<AlertRun[]>([]);
  const [templates, setTemplates] = useState<{ name: string; language: string; status: string | null }[]>([]);
  const [saving, setSaving] = useState(false);
  const [testPhone, setTestPhone] = useState("");
  const [testing, setTesting] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/gold-rates/alerts/settings");
    if (!res.ok) return;
    const data = await res.json();
    setSettings({
      ...data.settings,
      send_minute_ist: data.settings.send_minute_ist ?? 0,
      audience: data.settings.audience ?? "subscribers",
      catalog_url: data.settings.catalog_url ?? null,
      big_move_threshold: Number(data.settings.big_move_threshold),
    });
    setSubscribers(data.subscribers);
    setOptedIn(data.optedIn ?? 0);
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
                      Name <code>{SUGGESTED_GOLD_ALERT_TEMPLATE.name}</code>, category Marketing.
                      Header: {SUGGESTED_GOLD_ALERT_TEMPLATE.header}. Buttons:{" "}
                      {SUGGESTED_GOLD_ALERT_TEMPLATE.buttons.join(", ")}.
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
              <div className="grid gap-2 sm:col-span-2">
                <Label className="text-muted-foreground">Who gets the daily rates</Label>
                <select
                  className={selectClass}
                  disabled={disabled}
                  value={settings.audience}
                  onChange={(e) => patch({ audience: e.target.value as GoldSettings["audience"] })}
                >
                  <option value="subscribers">Only customers who asked for rate alerts</option>
                  <option value="all_opted_in">
                    Every customer who agreed to offers ({optedIn} today)
                  </option>
                </select>
                <p className="text-xs text-muted-foreground">
                  Customers who tap &quot;Stop alerts&quot; or reply STOP are never sent again.
                </p>
              </div>
              <div className="grid gap-2 sm:col-span-2">
                <Label className="text-muted-foreground">Latest catalog link</Label>
                <Input
                  type="url"
                  placeholder="https://pradeepjewellers.in/jewellery"
                  disabled={disabled}
                  value={settings.catalog_url ?? ""}
                  onChange={(e) => patch({ catalog_url: e.target.value || null })}
                />
                <p className="text-xs text-muted-foreground">
                  Opens from the template&apos;s &quot;View catalog&quot; button. It must start with
                  the button address Meta approved.
                </p>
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
                <Input
                  type="time"
                  min="06:00"
                  max="21:59"
                  disabled={disabled}
                  value={`${String(settings.send_hour_ist).padStart(2, "0")}:${String(settings.send_minute_ist).padStart(2, "0")}`}
                  onChange={(e) => {
                    const [hour, minute] = e.target.value.split(":").map(Number);
                    if (Number.isInteger(hour) && Number.isInteger(minute)) {
                      patch({ send_hour_ist: hour, send_minute_ist: minute });
                    }
                  }}
                />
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

interface BirthdaySettings {
  enabled: boolean;
  template_name: string | null;
  template_language: string;
  send_hour_ist: number;
  send_minute_ist: number;
}

interface BirthdayRun {
  id: string;
  recipients: number;
  sent: number;
  failed: number;
  error: string | null;
  created_at: string;
}

/** Automatic birthday wishes: the template, the send time and recent runs. */
function BirthdayWishesCard() {
  const supabase = createClient();
  const { canEditSettings } = useAuth();
  const [settings, setSettings] = useState<BirthdaySettings | null>(null);
  const [eligible, setEligible] = useState(0);
  const [runs, setRuns] = useState<BirthdayRun[]>([]);
  const [templates, setTemplates] = useState<{ name: string; language: string; status: string | null }[]>([]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/birthday-wishes/settings");
    if (!res.ok) return;
    const data = await res.json();
    setSettings({
      enabled: data.settings.enabled,
      template_name: data.settings.template_name ?? null,
      template_language: data.settings.template_language ?? "en",
      send_hour_ist: data.settings.send_hour_ist ?? 10,
      send_minute_ist: data.settings.send_minute_ist ?? 0,
    });
    setEligible(data.eligible ?? 0);
    setRuns(data.runs ?? []);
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

  function patch(p: Partial<BirthdaySettings>) {
    setSettings((s) => (s ? { ...s, ...p } : s));
  }

  async function save() {
    if (!settings) return;
    setSaving(true);
    const res = await fetch("/api/birthday-wishes/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(settings),
    });
    const data = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) {
      toast.error(data.error ?? "Failed to save birthday settings");
      return;
    }
    toast.success("Birthday settings saved");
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
          <Cake className="size-4 text-primary" />
          Birthday wishes
        </CardTitle>
        <CardDescription className="text-muted-foreground">
          Sends the template below on a customer&apos;s birthday at the time you choose. Only
          customers who agreed to offers are sent one (customers who share their birthday in the bot
          agree to this).{" "}
          <span className="font-medium text-foreground">{eligible} customers</span> have a birthday
          saved and agreed to offers.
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
                {settings.enabled ? "Birthday wishes are on" : "Birthday wishes are off"}
              </span>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-2 sm:col-span-2">
                <Label className="text-muted-foreground">Birthday template (Marketing, approved)</Label>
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
                  <summary className="cursor-pointer">Suggested birthday template to submit to Meta</summary>
                  <div className="mt-2 space-y-1 rounded-lg border border-border bg-muted/50 p-3">
                    <p>
                      Name <code>{SUGGESTED_BIRTHDAY_TEMPLATE.name}</code>, category{" "}
                      {SUGGESTED_BIRTHDAY_TEMPLATE.category}. One variable: {"{{1}}"} is the
                      customer&apos;s first name. No other variables.
                    </p>
                    <pre className="whitespace-pre-wrap font-sans text-foreground">
                      {SUGGESTED_BIRTHDAY_TEMPLATE.body}
                    </pre>
                  </div>
                </details>
              </div>
              <div className="grid gap-2">
                <Label className="text-muted-foreground">Send time (IST)</Label>
                <Input
                  type="time"
                  min="06:00"
                  max="21:59"
                  disabled={disabled}
                  value={`${String(settings.send_hour_ist).padStart(2, "0")}:${String(settings.send_minute_ist).padStart(2, "0")}`}
                  onChange={(e) => {
                    const [hour, minute] = e.target.value.split(":").map(Number);
                    if (Number.isInteger(hour) && Number.isInteger(minute)) {
                      patch({ send_hour_ist: hour, send_minute_ist: minute });
                    }
                  }}
                />
              </div>
            </div>

            {canEditSettings && (
              <Button onClick={save} disabled={saving}>
                {saving ? <Loader2 className="size-4 animate-spin" /> : "Save"}
              </Button>
            )}

            {runs.length > 0 && (
              <div className="border-t border-border pt-4">
                <p className="mb-2 flex items-center gap-1.5 text-sm font-medium text-foreground">
                  <Gauge className="size-4 text-primary" /> Recent runs
                </p>
                <ul className="space-y-1 text-xs text-muted-foreground">
                  {runs.map((r) => (
                    <li key={r.id}>
                      {new Date(r.created_at).toLocaleString("en-IN")} · {r.sent}/{r.recipients} sent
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

interface CampaignDesign {
  id: string;
  image_url: string;
  title: string | null;
  active: boolean;
  last_shown_on: string | null;
  times_shown: number;
}

/** "New designs" shown one per day as the daily alert's image. */
function CampaignDesignsCard() {
  const { canEditSettings } = useAuth();
  const fileRef = useRef<HTMLInputElement>(null);
  const [designs, setDesigns] = useState<CampaignDesign[] | null>(null);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/gold-rates/alerts/designs");
    if (!res.ok) return;
    const data = await res.json();
    setDesigns(data.designs);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function onFile(file: File) {
    if (!/^image\/(jpeg|png)$/.test(file.type)) {
      toast.error("Use a JPEG or PNG photo.");
      return;
    }
    if (file.size > MEDIA_MAX_BYTES_BY_KIND.image) {
      toast.error("Photos must be 5 MB or smaller.");
      return;
    }
    setBusy(true);
    try {
      const { publicUrl } = await uploadAccountMedia("chat-media", file);
      const res = await fetch("/api/gold-rates/alerts/designs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image_url: publicUrl, title }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Could not save the design");
      setTitle("");
      toast.success("Design added");
      void load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function toggle(d: CampaignDesign) {
    await fetch("/api/gold-rates/alerts/designs", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: d.id, active: !d.active }),
    });
    void load();
  }

  async function remove(d: CampaignDesign) {
    await fetch(`/api/gold-rates/alerts/designs?id=${encodeURIComponent(d.id)}`, { method: "DELETE" });
    void load();
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-foreground">
          <ImagePlus className="size-4 text-primary" />
          New designs in the daily rates
        </CardTitle>
        <CardDescription className="text-muted-foreground">
          With an image-header alert template, each day&apos;s message shows one of these photos,
          taking turns, least recently shown first. Add new arrivals here as they come in.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {canEditSettings && (
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              placeholder="Name, e.g. Temple necklace (optional)"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void onFile(f);
              }}
            />
            <Button onClick={() => fileRef.current?.click()} disabled={busy}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : <ImagePlus className="size-4" />}
              Add photo
            </Button>
          </div>
        )}
        {!designs ? (
          <Loader2 className="size-4 animate-spin text-primary" />
        ) : designs.length === 0 ? (
          <p className="text-sm text-muted-foreground">No designs yet.</p>
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {designs.map((d) => (
              <li key={d.id} className="overflow-hidden rounded-lg border border-border">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={d.image_url}
                  alt={d.title ?? "Design"}
                  className={`aspect-square w-full object-cover ${d.active ? "" : "opacity-40"}`}
                />
                <div className="space-y-1 p-2 text-xs">
                  <p className="truncate font-medium text-foreground">{d.title || "Untitled"}</p>
                  <p className="text-muted-foreground">
                    {d.last_shown_on ? `Shown ${d.times_shown}×, last ${d.last_shown_on}` : "Not shown yet"}
                  </p>
                  {canEditSettings && (
                    <div className="flex items-center justify-between pt-1">
                      <label className="flex items-center gap-1.5 text-muted-foreground">
                        <Switch checked={d.active} onCheckedChange={() => void toggle(d)} />
                        {d.active ? "In rotation" : "Paused"}
                      </label>
                      <Button variant="ghost" size="icon" onClick={() => void remove(d)} aria-label="Delete design">
                        <Trash2 className="size-4" />
                      </Button>
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

const RATE_LINK_TEXT = "Hi, please send today's gold rate";

/**
 * A wa.me link for posters, Instagram and Google Business: the message
 * it pre-fills is answered by the bot with today's rates and an alert offer.
 */
function ShareRatesLinkCard() {
  const [number, setNumber] = useState("");
  const digits = number.replace(/\D/g, "");
  const link = digits.length >= 10
    ? `https://wa.me/${digits.length === 10 ? `91${digits}` : digits}?text=${encodeURIComponent(RATE_LINK_TEXT)}`
    : "";

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-foreground">
          <Megaphone className="size-4 text-primary" />
          Share the &quot;get today&apos;s rate&quot; link
        </CardTitle>
        <CardDescription className="text-muted-foreground">
          Put this link on Instagram, Google Business, receipts, or a QR code at the counter.
          Customers who tap it get today&apos;s rates on WhatsApp straight away, plus an offer of
          daily alerts.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-2 sm:max-w-sm">
          <Label className="text-muted-foreground">Shop&apos;s WhatsApp number</Label>
          <Input placeholder="e.g. 98XXXXXXXX" value={number} onChange={(e) => setNumber(e.target.value)} />
        </div>
        {link && (
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-lg border border-border bg-muted px-2.5 py-2 text-xs">
              {link}
            </code>
            <Button
              variant="outline"
              onClick={() => {
                void navigator.clipboard.writeText(link).then(() => toast.success("Link copied"));
              }}
            >
              <Copy className="size-4" /> Copy
            </Button>
          </div>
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
