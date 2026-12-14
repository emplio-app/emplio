"use client";

import { BellIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";

const ASKED = "emplio-notify-asked";
const remembered = () => {
  try {
    return localStorage.getItem(ASKED) === "1";
  } catch {
    return false;
  }
};

// Notifications in the browser (public/sw.js shows them, backend/src/push.ts sends them). Not in the iPhone app or the
// desktop app, which have their own. Asked for in a bar the person can say no to, never on page load.
const supported = () =>
  typeof window !== "undefined" &&
  "serviceWorker" in navigator &&
  "PushManager" in window &&
  "Notification" in window &&
  !document.documentElement.hasAttribute("data-desktop") &&
  !(window as { Capacitor?: unknown }).Capacitor;

async function subscribe(key: string) {
  const reg = await navigator.serviceWorker.register("/sw.js");
  await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
  const { endpoint, keys } = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  await api("/push/web", { endpoint, p256dh: keys.p256dh, auth: keys.auth });
}

// `open`: where a tapped notification takes the page. Returns the bar to show (null when none is due).
export function useWebNotifications(signedIn: boolean, open: (path: string) => void) {
  const [key, setKey] = useState<string>();
  const [ask, setAsk] = useState(false);

  useEffect(() => {
    if (!signedIn || !supported()) return;
    let off = false;
    void api<{ key: string | null }>("/push/web/key")
      .then(async ({ key }) => {
        if (off || !key) return;
        setKey(key);
        if (Notification.permission === "granted") await subscribe(key); // keeps this sign-in's link to the browser current
        else if (Notification.permission === "default" && !remembered()) setAsk(true);
      })
      .catch(() => {});
    const onMessage = (e: MessageEvent) => typeof e.data?.open === "string" && open(e.data.open);
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => {
      off = true;
      navigator.serviceWorker.removeEventListener("message", onMessage);
    };
  }, [signedIn, open]);

  const answer = async (yes: boolean) => {
    setAsk(false);
    try {
      localStorage.setItem(ASKED, "1");
    } catch {}
    if (yes && key && (await Notification.requestPermission()) === "granted") await subscribe(key).catch(() => {});
  };
  return ask ? (
    // one slim line, so it doesn't push every page down on a phone
    <div className="flex h-11 shrink-0 items-center gap-2 border-b bg-muted pr-1 pl-4 text-sm">
      <BellIcon className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate">Get notified when Emplio needs you</span>
      <Button size="sm" onClick={() => void answer(true)}>
        Turn on
      </Button>
      <Button size="icon-sm" variant="ghost" aria-label="Not now" onClick={() => void answer(false)}>
        <XIcon />
      </Button>
    </div>
  ) : null;
}
