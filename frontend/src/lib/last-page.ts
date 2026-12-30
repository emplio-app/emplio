"use client";

import { useRouter } from "next/navigation";
import { isMenuPage } from "@/lib/menu";

// The pages they came through, for every Back arrow in the app: a chat opened from another chat goes back to that chat.
// Kept for the tab, so a reload doesn't lose the way back (template.tsx adds each page)
const KEY = "emplio-trail";
let trail: string[] | undefined;
let before: string[] = [];
let back = false;
const pathOf = (href: string) => href.split(/[?#]/)[0]!;
const isDraft = (href: string) => pathOf(href) === "/chat";
const load = () => {
  if (trail) return trail;
  try {
    trail = JSON.parse(sessionStorage.getItem(KEY) ?? "[]") as string[];
  } catch {
    trail = [];
  }
  return trail;
};

const keep = (next: string[]) => {
  trail = next;
  try {
    sessionStorage.setItem(KEY, JSON.stringify(next));
  } catch {}
};

export function visit(href: string) {
  before = load();
  keep(nextTrail(before, href, back));
  back = false;
}
// The browser's own back and forward, a swipe, the Mac app's arrows. Next may have drawn the page (and so visited it)
// before this is heard: then that visit is counted again, as going back
if (typeof window !== "undefined")
  window.addEventListener("popstate", () => {
    const here = load().at(-1);
    if (here && pathOf(here) === location.pathname) keep(nextTrail(before, here, true));
    else back = true;
  });

export function nextTrail(was: string[], href: string, back: boolean) {
  const path = pathOf(href);
  // one of the menu's own pages: nothing to go back to from there
  if (isMenuPage(path)) return [href];
  const at = back ? was.findLastIndex((p) => pathOf(p) === path) : -1;
  if (at >= 0) return [...was.slice(0, at), href];
  // the same page with other filters, or a new chat that has just got its own address
  const last = was.at(-1);
  if (last && (pathOf(last) === path || isDraft(last))) return [...was.slice(0, -1), href];
  return [...was, href].slice(-50);
}

// Back: the page before this one, else (a link opened straight) where this page belongs
export function useBack(otherwise = "/home") {
  const router = useRouter();
  return () => {
    const to = load().at(-2) ?? otherwise;
    back = true;
    router.push(to);
  };
}
