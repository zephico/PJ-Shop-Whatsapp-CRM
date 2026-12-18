"use client";

import { useCallback, useEffect, useState } from "react";
import { Bell, BellOff, Send, Smartphone } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { SettingsPanelHead } from "./settings-panel-head";

type State =
  | "loading"
  | "unsupported"
  | "needs-install" // iPhone/iPad Safari tab: must be added to Home Screen first
  | "not-configured"
  | "denied"
  | "off"
  | "on";

const PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function isIos(): boolean {
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

async function getRegistration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration("/");
  if (existing) return existing;
  await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
  return navigator.serviceWorker.ready;
}

/**
 * Phone / browser notifications for new WhatsApp messages (Web Push).
 * Each device opts in separately, from this page.
 */
export function NotificationsPanel() {
  const [state, setState] = useState<State>("loading");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (isIos() && !isStandalone()) return setState("needs-install");
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
      return setState("unsupported");
    }
    if (!PUBLIC_KEY) return setState("not-configured");
    if (Notification.permission === "denied") return setState("denied");
    const reg = await navigator.serviceWorker.getRegistration("/");
    const sub = await reg?.pushManager.getSubscription();
    setState(sub && Notification.permission === "granted" ? "on" : "off");
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function enable() {
    if (!PUBLIC_KEY) return;
    setBusy(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "denied" : "off");
        return;
      }
      const reg = await getRegistration();
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(PUBLIC_KEY),
        }));
      const res = await fetch("/api/push/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscription: sub.toJSON(), userAgent: navigator.userAgent }),
      });
      if (!res.ok) {
        await sub.unsubscribe();
        throw new Error((await res.json().catch(() => null))?.error ?? "Could not save this device");
      }
      setState("on");
      toast.success("Notifications are on for this device");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not turn notifications on");
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.getRegistration("/");
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        await fetch("/api/push/subscribe", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: sub.endpoint }),
        });
        await sub.unsubscribe();
      }
      setState("off");
      toast.success("Notifications are off for this device");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not turn notifications off");
    } finally {
      setBusy(false);
    }
  }

  async function sendTest() {
    setBusy(true);
    try {
      const res = await fetch("/api/push/test", { method: "POST" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? "Test failed");
      toast.success("Test notification sent");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Test failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="max-w-3xl animate-in fade-in-50 duration-200">
      <SettingsPanelHead
        title="Notifications"
        description="Get a notification on this phone or computer whenever a customer sends a WhatsApp message. Turn it on separately on each device."
      />

      <div className="space-y-4 rounded-lg border border-border bg-card p-5">
        <div className="flex items-start gap-3">
          {state === "on" ? (
            <Bell className="mt-0.5 size-5 text-primary" />
          ) : (
            <BellOff className="mt-0.5 size-5 text-muted-foreground" />
          )}
          <div className="space-y-1 text-sm">
            <p className="font-medium text-foreground">{headline(state)}</p>
            <p className="text-muted-foreground">{detail(state)}</p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {state === "off" && (
            <Button onClick={enable} disabled={busy}>
              <Bell className="size-4" /> Turn on notifications
            </Button>
          )}
          {state === "on" && (
            <>
              <Button onClick={sendTest} disabled={busy}>
                <Send className="size-4" /> Send test notification
              </Button>
              <Button variant="outline" onClick={disable} disabled={busy}>
                <BellOff className="size-4" /> Turn off
              </Button>
            </>
          )}
        </div>

        {state === "needs-install" && (
          <div className="flex items-start gap-3 rounded-md bg-muted p-3 text-sm text-muted-foreground">
            <Smartphone className="mt-0.5 size-4 shrink-0" />
            <ol className="list-decimal space-y-1 pl-4">
              <li>Open this site in Safari (iOS 16.4 or newer).</li>
              <li>Tap the Share button, then <strong>Add to Home Screen</strong>.</li>
              <li>Open WACRM from the new Home Screen icon and come back to this page.</li>
            </ol>
          </div>
        )}
      </div>
    </section>
  );
}

function headline(state: State): string {
  switch (state) {
    case "loading": return "Checking this device…";
    case "unsupported": return "This browser can't show push notifications";
    case "needs-install": return "Add WACRM to your Home Screen first";
    case "not-configured": return "Notifications are not set up on the server";
    case "denied": return "Notifications are blocked";
    case "off": return "Notifications are off on this device";
    case "on": return "Notifications are on for this device";
  }
}

function detail(state: State): string {
  switch (state) {
    case "unsupported": return "Try Chrome on Android, or Safari 16.4+ on iPhone after adding the app to your Home Screen.";
    case "needs-install": return "iPhone only allows notifications for apps added to the Home Screen.";
    case "not-configured": return "Ask your admin to add the VAPID keys to the server settings.";
    case "denied": return "Allow notifications for this site in your browser or phone settings, then reload this page.";
    case "off": return "You will not be told about new customer messages on this device.";
    case "on": return "You will be notified when a customer messages. Tap the notification to open the chat.";
    default: return "";
  }
}
