"use client";

import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useRef } from "react";
import { MENU, menuAt } from "@/lib/menu";
import { visit } from "@/lib/last-page";

// The new page drifts in from the side its menu item lies on.
const tabOf = (path: string) => MENU.indexOf(menuAt(path));

let previous: string | null = null;

// A template, not a layout: its animation plays on each page change (globals.css .page-in).
export default function AppTemplate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const page = useRef<HTMLDivElement>(null);
  // An effect, not worked out while drawing: Next keeps visited pages alive and shows them again, and this runs
  // each time one comes back. Pages outside the tabs just fade.
  useLayoutEffect(() => {
    if (previous === pathname) return;
    const from = previous === null ? -1 : tabOf(previous);
    const to = tabOf(pathname);
    page.current?.style.setProperty("--page-direction", String(from < 0 || to < 0 ? 0 : Math.sign(to - from)));
    previous = pathname;
  }, [pathname]);
  // where the Back arrows go; again on leaving, so with the filters and tabs as they last were
  useEffect(() => {
    visit(pathname + (location.pathname === pathname ? location.search : ""));
    const leaving = () => location.pathname === pathname && visit(pathname + location.search);
    document.addEventListener("click", leaving, true);
    return () => document.removeEventListener("click", leaving, true);
  }, [pathname]);
  return (
    <div ref={page} className="page-in flex min-h-0 w-full flex-1 flex-col">
      {children}
    </div>
  );
}
