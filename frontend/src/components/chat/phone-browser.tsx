"use client";

import { ArrowDownIcon, ArrowLeftIcon, ArrowUpIcon, Maximize2Icon } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import { Cursor, useWay, type Size } from "./browser-pointer";

// The live browser on a phone: a picture of the page that can be made big and moved around, as the live view can't be there.
// A tap goes to the server, which does it in the page and says what it landed on (backend pages.ts screen, touch).
type Shot = { n: number; size: Size; site: string; picture: string };
type Landed = { box: { label: string; value: string; secret: boolean; number: boolean } | null; choices: string[] | null };

// under lg the panel covers the chat (SidePanel in browser-panel.tsx)
const WIDE = "(min-width: 1024px)";
export const isNarrow = () => !matchMedia(WIDE).matches;
export const useNarrow = () =>
  useSyncExternalStore(
    (changed) => {
      const m = matchMedia(WIDE);
      m.addEventListener("change", changed);
      return () => m.removeEventListener("change", changed);
    },
    isNarrow,
    () => false,
  );

// null: not yet, or it can't be shown this way (gone: true)
function useShot(chat: string) {
  const [shot, setShot] = useState<Shot | null>(null);
  const [gone, setGone] = useState(false);
  useEffect(() => {
    let on = true;
    const rest = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
    void (async () => {
      let after = 0;
      while (on) {
        if (document.visibilityState !== "visible") {
          await rest(500);
          continue;
        }
        const next = await api<Shot | { n: 0 }>(`/conversations/${chat}/browser/screen?after=${after}`).catch(() => null);
        if (!on) return;
        if (!next?.n) {
          if (next) setGone(true);
          await rest(1500);
          continue;
        }
        setGone(false);
        if (next.n === after) continue;
        after = next.n;
        // decoded before it's shown, so the picture never blinks
        const image = new Image();
        image.src = (next as Shot).picture;
        await image.decode().catch(() => {});
        if (on) setShot(next as Shot);
      }
    })();
    return () => {
      on = false;
    };
  }, [chat]);
  return { shot, gone };
}

// A window onto the part of the page Emplio is working on, big enough to read; once it's done working, the
// top of the page at its full width. A tap opens all of it
export function BrowserStrip({ chat, name, resting, onOpen }: { chat: string; name?: string; resting: boolean; onOpen: () => void }) {
  const { shot } = useShot(chat);
  const way = useWay(chat);
  const at = way?.path.at(-1) ?? { x: 330, y: 150 };
  const size = shot?.size ?? { width: 1280, height: 900 };
  // the picture is 2.2 times as wide as the window, held inside its edges
  const zoom = resting ? 1 : 2.2;
  const share = 0.5625 / (size.height / size.width);
  const left = Math.min(Math.max(at.x / size.width - 0.5 / zoom, 0), 1 - 1 / zoom);
  const top = resting ? 0 : Math.min(Math.max(at.y / size.height - (0.5 * share) / zoom, 0), Math.max(0, 1 - share / zoom));
  return (
    <Button variant="outline" onClick={onOpen} aria-label="See the website" className="flex h-auto w-full max-w-md flex-col items-stretch gap-0 overflow-hidden rounded-2xl p-0 lg:hidden">
      <span className="relative block aspect-video overflow-hidden bg-muted">
        {shot ? (
          <span className="absolute top-0 left-0 block origin-top-left transition-[width,transform] duration-700 ease-out motion-reduce:transition-none" style={{ width: `${zoom * 100}%`, aspectRatio: size.width / size.height, transform: `translate(${-left * 100}%, ${-top * 100}%)` }}>
            {/* a data address, not a file of ours */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={shot.picture} alt="" className="size-full" />
            {way && !resting && <Cursor {...way} />}
          </span>
        ) : (
          <Spinner className="absolute inset-0 m-auto size-6 text-muted-foreground" />
        )}
      </span>
      <span className="flex min-h-11 items-center gap-2 px-3 text-left">
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{[name, shot?.site].filter(Boolean).join(" · ") || "Opening the site"}</span>
        <Maximize2Icon className="size-4 shrink-0 text-muted-foreground" />
      </span>
    </Button>
  );
}

// All of it. Theirs: twice as wide as the screen, moved around with a finger. otherwise: what's shown when there's no picture
export function PhoneBrowser({ chat, mine, otherwise }: { chat: string; mine: boolean; otherwise: React.ReactNode }) {
  const { shot, gone } = useShot(chat);
  const way = useWay(chat);
  const [landed, setLanded] = useState<Landed | null>(null);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState("");
  // one after the other, in the order they were made
  const line = useRef(Promise.resolve());
  const touch = (t: Record<string, unknown>) =>
    void (line.current = line.current.then(() => api<Landed>(`/conversations/${chat}/browser/touch`, t)).then(
      (l) => (setProblem(""), setLanded(l), setText(l.box?.value ?? "")),
      (e: Error) => setProblem(e.message),
    ));
  if (gone && !shot) return otherwise;
  if (!shot) return <Spinner className="m-auto size-7 text-muted-foreground" />;
  const { width, height } = shot.size;
  const tap = (e: React.MouseEvent<HTMLElement>) => {
    if (!mine) return;
    const r = e.currentTarget.getBoundingClientRect();
    touch({ x: Math.max(0, ((e.clientX - r.left) / r.width) * width), y: Math.max(0, ((e.clientY - r.top) / r.height) * height) });
  };
  return (
    <div className="flex size-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-auto overscroll-contain rounded-lg border bg-background">
        {/* a picture of a page, not a button to look like one */}
        <button type="button" aria-label={shot.site || "The website"} onClick={tap} className="relative block touch-manipulation" style={{ width: mine ? "200%" : "100%" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={shot.picture} alt="" width={width} height={height} className="h-auto w-full" draggable={false} />
          {!mine && way && <Cursor {...way} />}
        </button>
      </div>
      {mine && (
        <div className="flex flex-col gap-2 pt-2">
          {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
          {landed?.choices && (
            <div className="max-h-56 overflow-y-auto rounded-lg border bg-background" role="listbox" aria-label="Choose one">
              {landed.choices.map((c, i) => (
                <Button key={i} variant="ghost" role="option" aria-selected={false} className="h-12 w-full justify-start rounded-none text-base whitespace-normal" onClick={() => touch({ choose: i })}>
                  {c || "(empty)"}
                </Button>
              ))}
            </div>
          )}
          {landed?.box && (
            <form className="flex items-center gap-2" onSubmit={(e) => (e.preventDefault(), touch({ text }))}>
              <Input
                autoFocus
                aria-label={landed.box.label || "Type here"}
                placeholder={landed.box.label || "Type here"}
                type={landed.box.secret ? "password" : "text"}
                inputMode={landed.box.number ? "numeric" : undefined}
                autoComplete="off"
                autoCapitalize="none"
                className="h-11 flex-1 bg-background text-base"
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
              <Button type="submit" className="h-11 px-5 text-base">
                Type it
              </Button>
            </form>
          )}
          {/* a phone has no wheel to scroll with */}
          <div className="flex gap-2">
            {(
              [
                ["Back", ArrowLeftIcon, { back: true }],
                ["Up", ArrowUpIcon, { scroll: -600 }],
                ["Down", ArrowDownIcon, { scroll: 600 }],
              ] as const
            ).map(([label, Icon, t]) => (
              <Button key={label} variant="outline" className="h-11 flex-1 bg-background text-base" onClick={() => touch(t)}>
                <Icon className="size-4" /> {label}
              </Button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
