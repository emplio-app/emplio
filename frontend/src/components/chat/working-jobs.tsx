"use client";

import type { WorkingJob } from "@emplio/shared";
import { ChevronDownIcon, MessageCircleQuestionMarkIcon, SquareIcon, XIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { BrowserPanel, BrowserProvider, useLiveBrowser } from "@/components/chat/browser-panel";
import { BrowserStrip, isNarrow } from "@/components/chat/phone-browser";
import { Need } from "@/components/home/need";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useTasks } from "@/lib/api";

const NONE: never[] = [];
// jobs whose browser has opened by itself: once each, also across leaving the chat and coming back
const autoOpened = new Set<string>();

// A job started from this chat, right in it: the step it's on, its browser live (a tap makes it big, to take over), and
// what it needs from them: its question, till they write on in this chat (said). Nothing while that's answered, as it may
// be the answer, passed on; then, if the job still waits, a line that opens the question again.
// panel: where the big browser goes, beside the chat. watching: this one's is the big one. Its browser opens there by
// itself (not on a phone, where it would cover the chat). done: the job is over, and only its open browser still shows.
// free: nothing else is beside the chat, so it may open by itself
export function WorkingJobRow({ w, said, replying, panel, watching, done, free, onWatch, onStop }: { w: WorkingJob; said?: { id: string; at?: string }; replying: boolean; panel: HTMLElement | null; watching: boolean; done: boolean; free: boolean; onWatch: () => void; onStop: () => void }) {
  // a finished job with no browser by now has none to show: stop looking
  const [gaveUp, setGaveUp] = useState(false);
  const live = useLiveBrowser(w.chatId, NONE, !gaveUp);
  useEffect(() => {
    if (!done || live.url) return;
    const timer = setTimeout(() => setGaveUp(true), 15_000);
    return () => clearTimeout(timer);
  }, [done, live.url]);
  // closed by them, it stays closed; and it never takes the place of what they're looking at
  useEffect(() => {
    if (!live.url || autoOpened.has(w.id) || isNarrow()) return;
    autoOpened.add(w.id);
    if (!free) return;
    onWatch();
    live.show();
  }, [live, onWatch, free, w.id]);
  const task = useTasks().data?.find((t) => t.id === w.id);
  const asking = w.status === "asking";
  // a message just sent has no time yet: it's a new one since the question came up
  const at = asking ? task?.updatedAt : undefined;
  const [asked, setAsked] = useState({ at, said: said?.id });
  if (asked.at !== at) setAsked({ at, said: said?.id });
  const wroteOn = !!at && !!said && (said.at ? said.at > at : said.id !== asked.said);
  // opened again, till they write once more
  const [opened, setOpened] = useState<string>();
  const small = wroteOn && opened !== `${at} ${said.id}`;
  const watch = () => (onWatch(), live.show());
  const big =
    watching &&
    panel &&
    createPortal(
      <BrowserProvider value={live}>
        <BrowserPanel />
      </BrowserProvider>,
      panel,
    );
  if (done) return big || null;
  if (task && small && replying) return null;
  return (
    <div className="flex flex-col gap-2">
      {asking && task && small ? (
        <Button variant="outline" className="h-auto min-h-14 w-full justify-start gap-3 rounded-2xl bg-card px-4 py-2 text-left whitespace-normal" aria-expanded={false} onClick={() => setOpened(`${at} ${said!.id}`)}>
          <MessageCircleQuestionMarkIcon className="size-5 shrink-0 text-warning" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{[w.name, task.clientName].filter(Boolean).join(" · ")}</span>
            <span className="block truncate text-sm font-normal text-warning">{task.waitingOn?.startsWith("your OK: ") ? "Still needs your OK" : "Still needs your answer"}</span>
          </span>
          <ChevronDownIcon className="size-5 shrink-0 text-muted-foreground" />
        </Button>
      ) : asking && task ? (
        <Need needs={{ tasks: [task], chats: [] }} />
      ) : (
        <div className="flex min-w-0 items-center rounded-2xl border bg-card pr-1.5">
          <Link href={`/chat/${w.chatId}`} title={w.name} className="flex min-h-14 min-w-0 flex-1 items-center gap-3 px-4 py-2">
            <Spinner className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{[w.name, task?.clientName].filter(Boolean).join(" · ")}</span>
              <Shimmer as="span" className="block truncate text-sm">
                {asking ? "Waiting for your answer" : (task?.step ?? "Working on it")}
              </Shimmer>
            </span>
          </Link>
          <Button variant="ghost" size="icon" className="size-10 text-muted-foreground" aria-label={asking ? `Stop ${w.name} waiting` : `Stop ${w.name}`} title={asking ? "Stop waiting" : "Stop"} onClick={onStop}>
            {asking ? <XIcon className="size-4" /> : <SquareIcon className="size-3 fill-current" />}
          </Button>
        </div>
      )}
      {live.url &&
        !(watching && live.open) &&
        // the browser on their own computer has no picture to show here
        (live.url.includes("/device-live/") ? (
          <Button variant="outline" className="self-start" onClick={watch}>
            Watch it live
          </Button>
        ) : (
          <BrowserStrip chat={w.chatId} resting={asking} onOpen={watch} />
        ))}
      {big}
    </div>
  );
}
