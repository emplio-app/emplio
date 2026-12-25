import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { API_URL } from "@/lib/api";

// Emplio's mouse, drawn by the app over the live browser and never in the website. It glides by every place it went, in
// slight curves like a hand's. While someone is looking, Emplio presses once it's there (backend pages.ts arrive).
type Went = { x: number; y: number; n: number; words: string; press: boolean };
export type Size = { width: number; height: number };
type Way = { size: Size; path: Went[] };

// the bars above the page in the live view: the hosted one's, and our own viewer's (backend browser-host.ts)
const barsOf = (url: string) => (url.includes("/browser-live/") ? 92 : 70);
const glide = (t: number) => t * t * t * (10 - 15 * t + 6 * t * t);

// Asked for again as soon as the last answer came; the server answers when it goes somewhere. Null: nowhere yet
export function useWay(chat: string) {
  const [way, setWay] = useState<Way | null>(null);
  useEffect(() => {
    const stop = new AbortController();
    const rest = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
    void (async () => {
      let after = 0;
      while (!stop.signal.aborted) {
        if (document.visibilityState !== "visible") {
          await rest(500);
          continue;
        }
        // looking away ends the question, so Emplio doesn't wait for a mouse nobody sees
        const away = new AbortController();
        const hide = () => document.visibilityState !== "visible" && away.abort();
        document.addEventListener("visibilitychange", hide);
        const next = await fetch(`${API_URL}/conversations/${chat}/browser/pointer?after=${after}`, { credentials: "include", signal: AbortSignal.any([stop.signal, away.signal]) })
          .then((r) => (r.ok ? (r.json() as Promise<{ size: Size | null; path: Went[] }>) : null))
          .catch(() => null)
          .finally(() => document.removeEventListener("visibilitychange", hide));
        if (stop.signal.aborted) return;
        if (!next?.size) {
          await rest(1500);
          continue;
        }
        if (!next.path.length) continue;
        after = next.path.at(-1)!.n;
        setWay({ size: next.size, path: next.path });
      }
    })();
    return () => stop.abort();
  }, [chat]);
  return way;
}

export function BrowserPointer({ chat, url }: { chat: string; url: string }) {
  const way = useWay(chat);
  if (!way) return null;
  const { width, height } = way.size;
  return (
    // the page is as big as fits under the bars, in the middle, at the top
    <div aria-hidden className="pointer-events-none [container-type:size] absolute inset-x-0 bottom-0 overflow-hidden" style={{ top: barsOf(url) }}>
      <div className="relative mx-auto" style={{ width: `min(100cqw, 100cqh * ${width / height})`, aspectRatio: width / height }}>
        <Cursor {...way} />
      </div>
    </div>
  );
}

export function Cursor({ path, size: { width, height } }: Way) {
  const ref = useRef<HTMLSpanElement>(null);
  const ring = useRef<HTMLSpanElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  const was = useRef(false);
  const end = path.at(-1)!;
  useLayoutEffect(() => {
    const e = ref.current!;
    const page = e.parentElement!;
    const spot = ({ x, y }: { x: number; y: number }) => ({ left: `${(x / width) * 100}%`, top: `${(y / height) * 100}%` });
    // where it is now, also in the middle of a glide
    const now = getComputedStyle(e);
    let from = { x: (parseFloat(now.left) / page.clientWidth) * width, y: (parseFloat(now.top) / page.clientHeight) * height };
    const first = !was.current;
    was.current = true;
    Object.assign(e.style, spot(end));
    const frames: { left: string; top: string; at: number }[] = [];
    let ms = 0;
    // the first time it's simply there: what it did before they looked is over
    if (!first && !matchMedia("(prefers-reduced-motion: reduce)").matches)
      for (const p of path) {
        const [a, dx, dy] = [from, p.x - from.x, p.y - from.y];
        const far = Math.hypot(dx, dy);
        if (far < 1) continue;
        const takes = Math.min(300 + 0.4 * far, 750);
        const bow = (Math.min(far * 0.1, 50) / far) * (dx < 0 ? -1 : 1);
        for (let i = 0; i <= 30; i++) {
          const t = glide(i / 30);
          const side = bow * Math.sin(Math.PI * t);
          frames.push({ ...spot({ x: a.x + dx * t + dy * side, y: a.y + dy * t - dx * side }), at: ms + takes * (i / 30) });
        }
        ms += takes;
        from = p;
      }
    // many places at once go quicker
    const duration = Math.min(ms, 1800);
    if (ms) {
      e.getAnimations().forEach((a) => a.cancel());
      e.animate(frames.map(({ at, ...f }) => ({ ...f, offset: at / ms })), { duration });
    }
    if (first) return;
    if (end.press) ring.current!.animate({ opacity: [0.9, 0], transform: ["scale(0.2)", "scale(1)"] }, { delay: duration, duration: 650, easing: "ease-out" });
    if (end.words) label.current!.animate({ opacity: [1, 1, 0], offset: [0, 0.85, 1] }, { duration: duration + 1300 });
  }, [path, end, width, height]);
  // its words stay inside the page
  const [left, up] = [end.x > width * 0.7, end.y > height * 0.85];
  return (
    <span ref={ref} className="absolute size-0">
      <span ref={ring} className="absolute -top-5 -left-5 size-10 rounded-full border-2 border-primary bg-primary/30 opacity-0" />
      {/* the tip is the exact spot */}
      <svg viewBox="0 0 24 24" className="absolute -top-0.5 -left-0.5 size-5 max-w-none fill-primary stroke-white drop-shadow-md sm:size-7" strokeWidth="1.75" strokeLinejoin="round">
        <path d="M2.5 2.5 9.4 21l3-8.2 8.1-3.2z" />
      </svg>
      <span ref={label} className={`absolute max-w-60 truncate rounded-full bg-primary px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-primary-foreground opacity-0 shadow-sm ${left ? "right-1" : "left-5"} ${up ? "bottom-1" : "top-6"}`}>
        {end.words}
      </span>
    </span>
  );
}
