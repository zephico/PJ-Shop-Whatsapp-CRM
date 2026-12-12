"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2, ShieldCheck } from "lucide-react";

import { useCan } from "@/hooks/use-can";
import { Switch } from "@/components/ui/switch";

interface ConsentState {
  consent: {
    marketing_opt_in: boolean;
    marketing_opt_in_at: string | null;
    marketing_opt_in_source: string | null;
    marketing_opt_out_at: string | null;
  };
  goldAlerts: { frequency: string; active: boolean; last_alert_at: string | null } | null;
  events: { id: string; topic: string; action: string; source: string; created_at: string }[];
}

const SOURCE_LABEL: Record<string, string> = {
  whatsapp_bot: "WhatsApp bot",
  whatsapp_keyword: "WhatsApp keyword",
  gold_alert_signup: "gold alert signup",
  staff: "staff",
};

function fmt(iso: string | null | undefined): string {
  return iso ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "";
}

/**
 * Marketing consent + gold alert subscription for one contact, with a
 * staff toggle (e.g. after asking at the counter). Requirements doc #03.
 */
export function ContactConsent({ contactId }: { contactId: string }) {
  const canEdit = useCan("send-messages");
  const [state, setState] = useState<ConsentState | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/contacts/${contactId}/consent`);
    if (!res.ok) return;
    const data = (await res.json()) as ConsentState;
    setState(data);
  }, [contactId]);

  // Mounted with key={contactId}, so state starts empty per contact.
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/contacts/${contactId}/consent`)
      .then((res) => (res.ok ? (res.json() as Promise<ConsentState>) : null))
      .then((data) => {
        if (!cancelled && data) setState(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [contactId]);

  async function toggle(optIn: boolean) {
    if (!optIn && !window.confirm("Mark this customer as opted out? This also stops gold rate alerts.")) return;
    setSaving(true);
    const res = await fetch(`/api/contacts/${contactId}/consent`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ marketing_opt_in: optIn }),
    });
    setSaving(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      toast.error(data.error ?? "Failed to update consent");
      return;
    }
    toast.success(optIn ? "Marked as opted in" : "Marked as opted out");
    void load();
  }

  const c = state?.consent;
  const status = !c
    ? null
    : c.marketing_opt_in
      ? `Opted in ${fmt(c.marketing_opt_in_at)}${c.marketing_opt_in_source ? ` via ${SOURCE_LABEL[c.marketing_opt_in_source] ?? c.marketing_opt_in_source}` : ""}`
      : c.marketing_opt_out_at
        ? `Opted out ${fmt(c.marketing_opt_out_at)}`
        : "Not opted in";

  return (
    <div>
      <div className="flex items-center gap-2 px-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">
        <ShieldCheck className="h-3 w-3" />
        Marketing consent
      </div>
      {!state ? (
        <Loader2 className="mt-2 h-4 w-4 animate-spin text-primary" />
      ) : (
        <div className="mt-2 space-y-1.5 px-1 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-foreground">{status}</span>
            <Switch
              checked={Boolean(c?.marketing_opt_in)}
              disabled={!canEdit || saving}
              onCheckedChange={(checked) => void toggle(checked)}
              aria-label="Marketing opt-in"
            />
          </div>
          <p className="text-muted-foreground">
            Gold rate alerts:{" "}
            {state.goldAlerts?.active
              ? `${state.goldAlerts.frequency.replace("_", "-")}${state.goldAlerts.last_alert_at ? `, last sent ${fmt(state.goldAlerts.last_alert_at)}` : ""}`
              : "not subscribed"}
          </p>
          {state.events.length > 0 && (
            <details className="text-muted-foreground">
              <summary className="cursor-pointer">History</summary>
              <ul className="mt-1 space-y-0.5">
                {state.events.map((e) => (
                  <li key={e.id}>
                    {fmt(e.created_at)} · {e.topic === "gold_alerts" ? "gold alerts" : "marketing"}{" "}
                    {e.action === "opt_in" ? "on" : "off"} · {SOURCE_LABEL[e.source] ?? e.source}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
