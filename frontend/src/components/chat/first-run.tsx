"use client";

// A new person's first minutes: what Emplio is (the welcome dialog, once, right after signing up), and Telegram offered
// once they've sent a couple of messages.
import { SeePlans, track, useCreditStatus } from "@cloud/client";
import { inApp } from "@/lib/save-file";
import type { UIMessage } from "ai";
import { useQuery } from "@tanstack/react-query";
import {
  BellIcon,
  MailIcon,
  ShieldCheckIcon,
  UsersIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ChannelsDialog, type Channels, channelsQueryKey } from "@/components/chat/channels-dialog";
import { api, useMe } from "@/lib/api";
import { skipTour, startTour } from "@/components/tour";

// The sign-up chat sets this when someone has just signed up (or joined a team), for the chat they land on.
export const JUST_JOINED = "emplio-just-joined";
const TOUR = "emplio-tour";

// The product tour again (from More): the welcome dialog on Home, then the guided tour (tour.tsx).
// Already there, it opens at once; anywhere else, Home opens it when it loads.
export function takeTour(pathname: string, go: (path: string) => void) {
  track("tour_replayed");
  skipTour();
  if (pathname === "/home") return void dispatchEvent(new Event(TOUR));
  try {
    sessionStorage.setItem(JUST_JOINED, "tour");
  } catch {}
  go("/home");
}

// a burst of confetti for someone who has just signed up; a few lines of canvas rather than a library
export function confetti() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const c = document.createElement("canvas");
  c.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:100";
  c.width = innerWidth;
  c.height = innerHeight;
  document.body.append(c);
  const g = c.getContext("2d")!;
  const colors = ["#22c55e", "#16a34a", "#facc15", "#38bdf8", "#f472b6", "#a78bfa"];
  const bits = Array.from({ length: 50 }, (_, i) => {
    const left = i % 2 === 0;
    const a = (left ? -60 : -120) * (Math.PI / 180) + (Math.random() - 0.5) * 0.9;
    const v = 9 + Math.random() * 6;
    return { x: left ? 0 : c.width, y: c.height * 0.7, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: Math.random() * 6, s: 4 + Math.random() * 3, col: colors[i % colors.length]! };
  });
  const start = performance.now();
  const frame = (t: number) => {
    g.clearRect(0, 0, c.width, c.height);
    for (const b of bits) {
      b.vy += 0.35;
      b.vx *= 0.99;
      b.x += b.vx;
      b.y += b.vy;
      b.r += 0.1;
      g.save();
      g.translate(b.x, b.y);
      g.rotate(b.r);
      g.fillStyle = b.col;
      g.fillRect(-b.s / 2, -b.s / 4, b.s, b.s / 2);
      g.restore();
    }
    if (t - start < 2500) requestAnimationFrame(frame);
    else c.remove();
  };
  requestAnimationFrame(frame);
}

// what Emplio is, in a few words each
// three things the sign-up chat's greeting doesn't already say
const POINTS: [LucideIcon, string, string][] = [
  [ShieldCheckIcon, "Asks before it acts", "Nothing goes out without your OK."],
  [MailIcon, "Works in your apps", "Email, WhatsApp, Drive and more."],
  [UsersIcon, "For your whole team", "Anyone can give it work."],
];

// settled: the chat's first reply has finished (a job picked at sign-up runs first, uncovered)
export function WelcomeDialog({ settled }: { settled: boolean }) {
  const { data: me } = useMe();
  const credit = useCreditStatus().data;
  // "1": just signed up, no job; "after": just signed up with a job, once its reply is done; "tour": from the account menu
  const [from, setFrom] = useState(() => {
    try {
      return sessionStorage.getItem(JUST_JOINED);
    } catch {
      return null;
    }
  });
  const [open, setOpen] = useState(false);
  const due = from === "1" || from === "tour" || (from === "after" && settled);
  useEffect(() => {
    if (!due) return;
    try {
      sessionStorage.removeItem(JUST_JOINED);
    } catch {}
    // once: "after" would otherwise open it again after every later reply
    setFrom(null);
    track("welcome_seen");
    setOpen(true);
    // the celebration is here only, with the dialog
    if (from !== "tour") confetti();
  }, [due, from]);
  useEffect(() => {
    const again = () => setOpen(true);
    addEventListener(TOUR, again);
    return () => removeEventListener(TOUR, again);
  }, []);
  const business = me?.workspaces[0];
  if (!business) return null;
  const owner = business.role === "owner";
  // no free trial (switched off, or the day's are gone): nothing runs until a plan is picked
  const paused = !!credit?.paused;
  // closing it any way starts the guided tour, before they really start
  const close = () => {
    setOpen(false);
    startTour();
  };
  return (
    <Dialog open={open} onOpenChange={(o) => (o ? setOpen(true) : close())}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader className="items-center text-center">
          {/* eslint-disable-next-line @next/next/no-img-element -- the small logo */}
          <img src="/icon.svg" alt="" className="mb-2 size-12 rounded-2xl bg-primary/10 p-2.5 ring-1 ring-primary/15" />
          <DialogTitle className="font-heading text-2xl">{owner ? "Meet Emplio, your new employee" : `Welcome to ${business.name}`}</DialogTitle>
          <DialogDescription>{owner ? "Give it work the way you would a person." : `Emplio works for the whole team at ${business.name}.`}</DialogDescription>
        </DialogHeader>
        {paused && (
          <div className="rounded-xl border border-warning/30 bg-warning/10 p-3 text-sm">
            {inApp() ? "Emplio is paused for this business right now." : owner ? "Free trials are paused right now. Pick a plan and Emplio starts work straight away." : "Emplio is paused until the owner picks a plan."}
          </div>
        )}
        <ul className="grid gap-4 py-2">
          {POINTS.map(([Icon, title, what]) => (
            <li key={title} className="flex items-start gap-3">
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                <Icon className="size-4" />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium">{title}</span>
                <span className="block text-sm text-muted-foreground">{what}</span>
              </span>
            </li>
          ))}
        </ul>
        <DialogFooter className="flex-col gap-1 sm:flex-col">
          {paused && owner ? (
            <SeePlans />
          ) : (
            <>
              <Button className="w-full" size="lg" onClick={close}>
                Show me around
              </Button>
              <Button variant="ghost" size="sm" className="w-full text-muted-foreground" onClick={() => (track("welcome_skipped"), skipTour(), setOpen(false))}>
                Skip
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// In the iPhone app. Notifications are asked for once they've given Emplio a job, the moment a ping is worth having:
// iOS asks only once, so asking at sign-in, on top of the welcome dialog, mostly got a reflex "Don't Allow".
type PhonePush = {
  checkPermissions(): Promise<{ receive: string }>;
  requestPermissions(): Promise<{ receive: string }>;
  register(): Promise<void>;
};
// iPhone only: the Android app has no Firebase set up, and registering there crashed it right after sign-in
export const phonePush = () => {
  const cap = (window as { Capacitor?: { getPlatform?(): string; Plugins?: { PushNotifications?: PhonePush } } }).Capacitor;
  return cap?.getPlatform?.() === "ios" ? cap.Plugins?.PushNotifications : undefined;
};

const NOTIFY_ASKED = "emplio-notify-asked";
function useNotifyOffer(sent: number) {
  const [ask, setAsk] = useState(false);
  useEffect(() => {
    const push = phonePush();
    try {
      if (!push || sent < 1 || localStorage.getItem(NOTIFY_ASKED)) return;
    } catch {
      return;
    }
    // not decided yet: iOS hasn't asked
    void push.checkPermissions().then((p) => setAsk(p.receive.startsWith("prompt")), () => {});
  }, [sent]);
  const answer = (yes: boolean) => {
    setAsk(false);
    try {
      localStorage.setItem(NOTIFY_ASKED, "1");
    } catch {}
    track("notify_offer_answered", { yes });
    // granted: the app layout's listener sends the server this phone's address
    if (yes) void phonePush()?.requestPermissions().then((p) => (p.receive === "granted" ? phonePush()?.register() : undefined));
  };
  return { ask, answer };
}

// Under the empty composer, one at a time: notifications in the iPhone app first, then Telegram.
export function Offers({ messages }: { messages: UIMessage[] }) {
  const notify = useNotifyOffer(messages.filter((m) => m.role === "user").length);
  if (!notify.ask) return <TelegramOffer messages={messages} />;
  return (
    <div className="mb-2 flex items-center gap-3 rounded-xl border bg-card px-4 py-2.5 text-sm shadow-sm">
      <BellIcon className="size-4 shrink-0 text-primary" />
      <span className="min-w-0 flex-1 text-muted-foreground">Get a ping when Emplio finishes a job or needs your OK.</span>
      <Button size="sm" className="shrink-0" onClick={() => notify.answer(true)}>
        Turn on
      </Button>
      <Button variant="ghost" size="icon-xs" onClick={() => notify.answer(false)} aria-label="Not now" className="text-muted-foreground">
        <XIcon className="size-3.5" />
      </Button>
    </div>
  );
}

// After their second message, once: Emplio on their phone. Closing it is for good on this device.
const OFFERED = "emplio-telegram-offered";
export function TelegramOffer({ messages }: { messages: UIMessage[] }) {
  const [gone, setGone] = useState(() => {
    try {
      return !!localStorage.getItem(OFFERED);
    } catch {
      return false;
    }
  });
  const [open, setOpen] = useState(false);
  const sent = messages.filter((m) => m.role === "user").length;
  const { data } = useQuery({ queryKey: channelsQueryKey, queryFn: () => api<Channels>("/channels"), enabled: !gone && sent >= 2 });
  const close = () => {
    setGone(true);
    try {
      localStorage.setItem(OFFERED, "1");
    } catch {}
  };
  // on a laptop there's no bot (the live server has it), but the card still shows, to see how it looks
  const bot = !!data?.telegram.url || !!data?.whatsapp?.url || process.env.NODE_ENV === "development";
  if (gone || sent < 2 || !data || data.telegram.connected || data.whatsapp?.connected || !bot) return <ChannelsDialog open={open} onOpenChange={setOpen} />;
  return (
    <>
      <div className="mb-2 flex items-center gap-3 rounded-xl border bg-card px-4 py-2.5 text-sm shadow-sm">
        <img src="/logos/whatsapp.svg" className="size-4 shrink-0" alt="" />
        <span className="min-w-0 flex-1 text-muted-foreground">Chat with Emplio on WhatsApp or Telegram.</span>
        <Button size="sm" className="shrink-0" onClick={() => (track("telegram_offer_clicked"), close(), setOpen(true))}>
          Connect
        </Button>
        <Button variant="ghost" size="icon-xs" onClick={close} aria-label="Not now" className="text-muted-foreground">
          <XIcon className="size-3.5" />
        </Button>
      </div>
      <ChannelsDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
