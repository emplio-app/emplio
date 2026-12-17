"use client";

// A new person's first minutes: what Emplio can do (the welcome dialog, once, right after signing up), jobs to start
// with (the empty chat's cards), and Telegram offered once they've sent a couple of messages.
import { SeePlans, track, useCreditStatus } from "@cloud/client";
import { inApp } from "@/lib/save-file";
import { kindOf } from "@emplio/shared";
import type { UIMessage } from "ai";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ArrowUpRightIcon,
  BriefcaseIcon,
  BellIcon,
  CalendarClockIcon,
  FileTextIcon,
  GlobeIcon,
  MailIcon,
  MegaphoneIcon,
  SearchIcon,
  ShieldCheckIcon,
  ShuffleIcon,
  SparklesIcon,
  TableIcon,
  UsersIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ChannelsDialog, type Channels, channelsQueryKey } from "@/components/chat/channels-dialog";
import { api, tasksQueryKey, useMe, useTasks } from "@/lib/api";
import { skipTour, startTour } from "@/components/tour";

type Capability = { icon: LucideIcon; title: string; what: string; job: string };
// jobs a chat app can't do (its own browser, your apps, on a schedule, the whole team); the same for every business
export const CAPABILITIES: Capability[] = [
  { icon: FileTextIcon, title: "Documents and files", what: "Proposals, engagement letters, reports and client packs, as PDF or Word.", job: "Read our website and draft a one-page proposal template for new clients, as a Word file" },
  { icon: SearchIcon, title: "Research", what: "Looks things up and compares them for you.", job: "Research a prospect before my meeting: what they do, who runs it and recent news, on one page" },
  { icon: MegaphoneIcon, title: "Marketing", what: "Posts, newsletters and case studies in your voice.", job: "Read our website, then write a week of LinkedIn posts about our work that sound like us" },
  { icon: TableIcon, title: "Spreadsheets", what: "Client trackers and sheets, filled in and kept tidy.", job: "Make a client deadline tracker spreadsheet, and every Monday tell me what's due this week" },
  { icon: MailIcon, title: "Email and your apps", what: "Reads and drafts email, works in Gmail, Sheets, Slack and more.", job: "Connect my Gmail, read today's client emails and draft replies for me to approve" },
  { icon: CalendarClockIcon, title: "Repeating work", what: "Does a job every day or week without being asked.", job: "Every Monday at 9am, check which clients still owe us documents or approvals and draft a reminder to each" },
  { icon: GlobeIcon, title: "Its own browser", what: "Opens client portals and websites, fills forms and checks pages.", job: "Open our website like a new client would, try every page and form, and list what's broken" },
  { icon: UsersIcon, title: "Your whole team", what: "Everyone on the team can give it work.", job: "Help me add my team, then send each of them their list of client work every morning" },
];
// the empty chat's categories, each with a few starting jobs (the first is the card's own job)
const CARDS = CAPABILITIES.slice(0, 6);
const MORE: Record<string, string[]> = {
  "Documents and files": [
    "Write a friendly fee proposal template I can send to new clients, as a Word file",
    "Turn this week's client emails into a short status report as a PDF",
    "Make a one-page overview of our services for new clients",
  ],
  Research: [
    "Find 5 businesses that could use our services and tell me how to reach them",
    "Check what businesses like ours charge for our main services and tell me where we stand",
    "Read the news in our clients' industries this week and give me the 5 things that matter",
  ],
  Marketing: [
    "Write a short case study from our best client project this year",
    "Read our Google reviews and write a thank-you reply to each one",
    "Write an email to past clients we haven't worked with in a while",
  ],
  Spreadsheets: [
    "Make a sheet of every client with their services, fees and renewal dates",
    "Turn my client list into a tidy sheet, with duplicates removed",
    "Build a sheet of hours per client and warn me when a retainer runs over",
  ],
  "Email and your apps": [
    "Connect my Gmail and tell me which client emails need a reply today",
    "Read my unread email and give me a 5-line summary every morning",
    "Connect Slack and post a daily summary of what moved for each client",
  ],
  "Repeating work": [
    "Every evening at 6pm, send me a summary of what the team got done today",
    "Every Friday, write each client a short update and send them to me to approve",
    "Every morning at 8am, tell me which client deadlines are coming up",
  ],
};
// what's most useful at this hour comes first
const BY_HOUR = [
  ["Email and your apps", "Repeating work", "Spreadsheets"], // before noon: start the day
  ["Marketing", "Documents and files", "Research"], // afternoon: get things made
  ["Repeating work", "Spreadsheets", "Research"], // evening: set up tomorrow
];

const dayOfYear = () => Math.floor((Date.now() - new Date(new Date().getFullYear(), 0, 0).getTime()) / 864e5);

// ponytail: no per-business learning yet; hour of day, day of year and the shuffle button vary it
// each category shows this long before the next; a CSS animation (paused by hover, reduced motion: none) times it
const ROTATE_MS = 8000;

// the business's own kind of work first (shared kinds.ts, picked on the welcome page)
const OWN = "Client work";

// Emplio's own ideas for this person (tasks.ts "suggest"), in place of the starting ideas once there are any: Start
// sets it to work, Hide drops it for good. The rest are under Suggested in Tasks.
function Suggestions({ list }: { list: { id: string; title: string; notes: string | null }[] }) {
  const queryClient = useQueryClient();
  const act = useMutation({
    mutationFn: ({ id, start }: { id: string; start: boolean }) =>
      start ? api(`/tasks/${id}/start`, {}) : api(`/tasks/${id}`, { status: "hidden" }, "PATCH"),
    onSuccess: (_, { start }) => start && toast.success("Emplio started on it", { description: "You'll get a message when it's done or needs you." }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: tasksQueryKey }),
  });
  return (
    <div className="mt-5">
      <p className="mb-2 flex items-center gap-1.5 px-1 text-sm text-muted-foreground">
        <SparklesIcon className="size-4 text-primary" />
        Suggested for you
      </p>
      <div className="overflow-hidden rounded-xl border bg-card">
        {list.slice(0, 3).map((t) => (
          <div key={t.id} className="flex items-center gap-3 border-b px-4 py-3 last:border-b-0">
            <span className="grid min-w-0 flex-1 gap-0.5 text-sm">
              <span className="font-medium">{t.title}</span>
              {t.notes && <span className="truncate text-muted-foreground">{t.notes}</span>}
            </span>
            <Button size="sm" variant="ghost" className="shrink-0 rounded-full text-muted-foreground" disabled={act.isPending} onClick={() => act.mutate({ id: t.id, start: false })}>
              Hide
            </Button>
            <Button size="sm" variant="outline" className="shrink-0 rounded-full" disabled={act.isPending} onClick={() => act.mutate({ id: t.id, start: true })}>
              Start
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
}

export function JobCards({ onPick, paused }: { onPick: (job: string) => void; paused?: boolean }) {
  const [shuffle, setShuffle] = useState(0);
  const [hover, setHover] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const me = useMe().data;
  const kind = kindOf(me?.workspaces[0]?.kind);
  const suggested = (useTasks().data ?? [])
    .filter((t) => t.status === "suggested" && t.requesterId === me?.user.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const cards = useMemo(() => {
    const hour = new Date().getHours();
    const first = BY_HOUR[hour < 12 ? 0 : hour < 18 ? 1 : 2]!;
    const rank = (t: string) => (first.includes(t) ? first.indexOf(t) : first.length);
    const general = [...CARDS].sort((a, b) => rank(a.title) - rank(b.title));
    return kind?.jobs.length ? [{ icon: BriefcaseIcon, title: OWN, what: "", job: kind.jobs[0]! }, ...general] : general;
  }, [kind]);
  const card = cards.find((c) => c.title === picked) ?? cards[0]!;
  const jobs = useMemo(() => {
    const all = [card.job, ...(card.title === OWN ? kind!.jobs.slice(1) : (MORE[card.title] ?? []))];
    const start = (dayOfYear() + shuffle) % all.length;
    return [0, 1, 2].map((i) => all[(start + i) % all.length]!);
  }, [card, shuffle, kind]);

  const next = () => (setPicked(cards[(cards.indexOf(card) + 1) % cards.length]!.title), setShuffle(0));
  if (suggested.length) return <Suggestions list={suggested} />;

  return (
    <div className="mt-5" onPointerEnter={(e) => e.pointerType === "mouse" && setHover(true)} onPointerLeave={() => setHover(false)} onFocus={() => setHover(true)} onBlur={() => setHover(false)}>
      <div className="-mx-4 flex snap-x scroll-px-4 gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:justify-center sm:overflow-visible sm:px-0 [&::-webkit-scrollbar]:hidden">
        {cards.map((c) => {
          const on = c === card;
          return (
            <button
              key={c.title}
              type="button"
              aria-pressed={on}
              onClick={() => (setPicked(c.title), setShuffle(0))}
              className={`relative flex shrink-0 snap-start items-center gap-2 overflow-hidden rounded-full border px-3.5 py-2 text-sm transition-colors active:scale-[0.97] ${on ? "border-primary/50 bg-card text-foreground" : "bg-card text-muted-foreground hover:bg-muted"}`}
            >
              {on && (
                <span
                  aria-hidden
                  // keyed so a new category (or a shuffle) starts it again; scaleX, not width, so nothing re-lays out
                  key={`${c.title}${shuffle}`}
                  onAnimationEnd={next}
                  className="absolute inset-0 origin-left bg-primary/10 motion-safe:animate-[chip-fill_linear_forwards]"
                  style={{ animationDuration: `${ROTATE_MS}ms`, animationPlayState: hover || paused ? "paused" : "running" }}
                />
              )}
              <c.icon className="relative size-4 text-primary" />
              <span className="relative">{c.title}</span>
            </button>
          );
        })}
      </div>
      <div key={`${card.title}${shuffle}`} className="mt-3 animate-[fade-in_250ms_ease-out] overflow-hidden rounded-xl border bg-card motion-reduce:animate-none">
        {jobs.map((job) => (
          <button
            key={job}
            type="button"
            onClick={() => (track("job_card_clicked", { card: card.title }), onPick(job))}
            className="flex w-full items-start gap-3 border-b px-4 py-3.5 text-left text-sm transition-colors last:border-b-0 hover:bg-muted active:bg-muted"
          >
            <span className="min-w-0 flex-1">{job}</span>
            <ArrowUpRightIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          </button>
        ))}
      </div>
      <Button
        variant="ghost"
        size="xs"
        onClick={() => setShuffle((n) => n + 1)}
        className="mx-auto mt-3 flex text-muted-foreground"
      >
        <ShuffleIcon className="size-3.5" />
        Show other ideas
      </Button>
    </div>
  );
}

// The sign-up chat sets this when someone has just signed up (or joined a team), for the chat they land on.
export const JUST_JOINED = "emplio-just-joined";
const TOUR = "emplio-tour";

// The product tour again (account menu): the welcome dialog in the main chat, then the guided tour (tour.tsx).
// Already in the main chat, it opens there; anywhere else, the main chat opens it when it loads.
export function takeTour(mainChat: string, pathname: string, go: (path: string) => void) {
  track("tour_replayed");
  skipTour();
  if (pathname === mainChat) return void dispatchEvent(new Event(TOUR));
  try {
    sessionStorage.setItem(JUST_JOINED, "tour");
  } catch {}
  go(mainChat);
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
