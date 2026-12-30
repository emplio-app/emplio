"use client";

import type { WorkingJob } from "@emplio/shared";
import { SquareIcon, XIcon } from "lucide-react";
import Link from "next/link";
import { createPortal } from "react-dom";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { BrowserPanel, BrowserProvider, useLiveBrowser } from "@/components/chat/browser-panel";
import { BrowserStrip } from "@/components/chat/phone-browser";
import { Need } from "@/components/home/need";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useTasks } from "@/lib/api";

const NONE: never[] = [];

// A job started from this chat, right in it: the step it's on, its browser live (a tap makes it big, to take over), and
// what it needs from them. panel: where the big one goes, beside the chat. watching: this one's is the big one
export function WorkingJobRow({ w, panel, watching, onWatch, onStop }: { w: WorkingJob; panel: HTMLElement | null; watching: boolean; onWatch: () => void; onStop: () => void }) {
  const live = useLiveBrowser(w.chatId, NONE, true);
  const task = useTasks().data?.find((t) => t.id === w.id);
  const asking = w.status === "asking";
  const watch = () => (onWatch(), live.show());
  return (
    <div className="flex flex-col gap-2">
      {asking && task ? (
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
      {watching &&
        panel &&
        createPortal(
          <BrowserProvider value={live}>
            <BrowserPanel />
          </BrowserProvider>,
          panel,
        )}
    </div>
  );
}
