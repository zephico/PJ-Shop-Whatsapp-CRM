"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Copy, Link2, Loader2, Plus, Trash2 } from "lucide-react";

import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { SourceSelect } from "@/components/contacts/source-select";
import {
  DEFAULT_REF_LINKS,
  REF_CODE_PATTERN,
  normalizeRefCode,
  refLinkMessage,
  refLinkUrl,
  sourceLabel,
  type RefLink,
} from "@/lib/source-tracking/sources";

const NUMBER_KEY = "wacrm:shop-whatsapp-number";

interface CustomLink extends RefLink {
  id: string;
}

/**
 * Links and QR codes that tell us where a customer came from.
 *
 * Each link opens WhatsApp with a ready-made first message ending in
 * "(ref:CODE)". When it arrives, the CRM reads the code and sets the
 * customer's source. Create a link here, then use it in an Instagram bio,
 * an ad, a printed QR code, and so on.
 */
export function SourceLinksCard() {
  const supabase = createClient();
  const { accountId, canEditSettings } = useAuth();
  const [number, setNumber] = useState("");
  const [custom, setCustom] = useState<CustomLink[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [label, setLabel] = useState("");
  const [code, setCode] = useState("");
  const [source, setSource] = useState("");

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNumber(window.localStorage.getItem(NUMBER_KEY) ?? "");
  }, []);

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from("source_links")
      .select("id, code, source, label")
      .order("created_at", { ascending: true });
    if (error) toast.error("Could not load your source links");
    setCustom((data ?? []) as CustomLink[]);
    setLoading(false);
  }, [supabase]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  function changeNumber(v: string) {
    setNumber(v);
    window.localStorage.setItem(NUMBER_KEY, v);
  }

  function copy(link: RefLink) {
    const url = refLinkUrl(number, link);
    if (!url) {
      toast.error("Enter the shop's WhatsApp number first");
      return;
    }
    void navigator.clipboard.writeText(url).then(() => toast.success("Link copied"));
  }

  async function add() {
    const finalCode = normalizeRefCode(code || label);
    if (!label.trim()) return toast.error("Give the link a name");
    if (!source) return toast.error("Choose where this link is used");
    if (!REF_CODE_PATTERN.test(finalCode)) {
      return toast.error("Code: 2–24 letters, numbers, - or _");
    }
    if (DEFAULT_REF_LINKS.some((l) => l.code === finalCode) || custom.some((l) => l.code === finalCode)) {
      return toast.error(`The code ${finalCode} is already in use`);
    }
    if (!accountId) return;
    setSaving(true);
    const { error } = await supabase
      .from("source_links")
      .insert({ account_id: accountId, code: finalCode, source, label: label.trim() });
    setSaving(false);
    if (error) return toast.error("Could not save the link");
    setLabel("");
    setCode("");
    setSource("");
    toast.success(`Link ${finalCode} created`);
    void load();
  }

  async function remove(id: string) {
    const { error } = await supabase.from("source_links").delete().eq("id", id);
    if (error) return toast.error("Could not delete the link");
    setCustom((prev) => prev.filter((l) => l.id !== id));
  }

  const row = (l: RefLink, id?: string) => (
    <div key={l.code} className="flex flex-wrap items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm">
      <div className="min-w-0 flex-1">
        <p className="font-medium text-foreground">
          {l.label} <code className="ml-1 rounded bg-muted px-1.5 py-0.5 text-xs">ref:{l.code}</code>
        </p>
        <p className="truncate text-xs text-muted-foreground">
          Source: {sourceLabel(l.source)} · Message: {refLinkMessage(l)}
        </p>
      </div>
      <Button variant="outline" size="sm" onClick={() => copy(l)}>
        <Copy className="size-4" /> Copy link
      </Button>
      {id && canEditSettings && (
        <Button variant="ghost" size="sm" aria-label={`Delete ${l.code}`} onClick={() => void remove(id)}>
          <Trash2 className="size-4" />
        </Button>
      )}
    </div>
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-foreground">
          <Link2 className="size-4 text-primary" />
          Source links
        </CardTitle>
        <CardDescription className="text-muted-foreground">
          Each link opens WhatsApp with a ready-made first message that ends in a code such as
          (ref:IG). When the customer sends it, the CRM sets their source automatically. Use the
          link on Instagram, Facebook, Google, ads, or turn it into a QR code for print.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-2 sm:max-w-sm">
          <Label className="text-muted-foreground">Shop&apos;s WhatsApp number</Label>
          <Input placeholder="e.g. 98XXXXXXXX" value={number} onChange={(e) => changeNumber(e.target.value)} />
        </div>

        <div className="space-y-2">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Ready to use</p>
          {DEFAULT_REF_LINKS.map((l) => row(l))}
        </div>

        <div className="space-y-2">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Your own links</p>
          {loading ? (
            <Loader2 className="size-4 animate-spin text-muted-foreground" />
          ) : custom.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              None yet. Add one for a campaign, a newspaper ad, a collaboration, and so on.
            </p>
          ) : (
            custom.map((l) => row(l, l.id))
          )}
        </div>

        {canEditSettings && (
          <div className="grid gap-3 rounded-lg border border-dashed border-border p-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label className="text-muted-foreground text-xs">Name</Label>
              <Input placeholder="e.g. Diwali newspaper ad" value={label} onChange={(e) => setLabel(e.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label className="text-muted-foreground text-xs">Code (optional)</Label>
              <Input
                placeholder="e.g. DIWALI25"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </div>
            <div className="grid gap-1.5 sm:col-span-2">
              <Label className="text-muted-foreground text-xs">Counts as source</Label>
              <SourceSelect value={source} onChange={setSource} />
            </div>
            <div className="sm:col-span-2">
              <Button onClick={() => void add()} disabled={saving}>
                {saving ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />} Create link
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
