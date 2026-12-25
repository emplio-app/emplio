"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useState } from "react";
import { MENU, menuAt } from "@/lib/menu";
import { haptic } from "@/lib/haptics";
import { useNeeds } from "@/lib/needs";
import { cn } from "@/lib/utils";

// Apple's own icon names, for the iPhone's bar
const IPHONE_ICON: Record<string, string> = { "/home": "house", "/tasks": "checklist", "/clients": "building.2", "/more": "ellipsis" };

const TAB = "relative flex min-w-0 flex-col items-center justify-center gap-0.5 text-[0.68rem] font-medium outline-none transition-opacity select-none active:opacity-60 [-webkit-touch-callout:none] [&_svg]:size-5";

// What sits on top of the page (a sheet, a menu, the side menu): the iPhone's own tab bar steps aside for it, and
// Android's back button closes it ((app)/layout.tsx).
export const ON_TOP = '[data-slot="dialog-content"], [data-slot="sheet-content"], [data-slot="alert-dialog-content"], [data-slot="sidebar"][data-mobile], [role="menu"], [role="listbox"]';

// The iPhone app's own tab bar (mobile/ios/App/App/AppDelegate.swift TabBarPlugin), Liquid Glass on iOS 26. Missing
// on older app builds and everywhere else, which get the page's own bar below.
type NativeTab = { id: string; title: string; icon: string; badge?: string };
type TabBar = {
  set(o: { tabs: NativeTab[]; selected?: string; visible: boolean }): Promise<{ height: number }>;
  addListener(event: "select", run: (e: { id: string }) => void): { remove(): void } | Promise<{ remove(): void }>;
};
const nativeBar = () =>
  (window as { Capacitor?: { isPluginAvailable?(name: string): boolean; Plugins?: { TabBar?: TabBar } } }).Capacitor?.isPluginAvailable?.("TabBar")
    ? (window as unknown as { Capacitor: { Plugins: { TabBar: TabBar } } }).Capacitor.Plugins.TabBar
    : undefined;

// Shown only on a phone, and not with something open on top. Typing doesn't hide it: the keyboard rises over it and
// falls away from it, as in the iPhone's own apps (hiding it on focus also caught a copy button's brief focus).
function useNativeVisible(bar: TabBar | undefined) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!bar) return;
    const phone = matchMedia("(max-width: 767.98px)");
    const check = () =>
      setVisible(phone.matches && !document.querySelector(ON_TOP));
    check();
    // portals open on the page's body
    const watch = new MutationObserver(check);
    watch.observe(document.body, { childList: true });
    phone.addEventListener("change", check);
    return () => (watch.disconnect(), phone.removeEventListener("change", check));
  }, [bar]);
  return visible;
}

// A phone's way around the app: the same four as the side menu, out of the way in a chat, which has the whole screen
// (globals.css [data-chat]). Hidden while typing: .bottom-tabs. It floats over the page as frosted glass: lists scroll on
// underneath it (.under-tabs).
export function BottomTabs() {
  const pathname = usePathname();
  const router = useRouter();
  const { count } = useNeeds();
  const inChat = /^\/chat(\/|$)/.test(pathname);
  const here = menuAt(pathname).href;
  useLayoutEffect(() => void document.documentElement.toggleAttribute("data-chat", inChat), [inChat]);
  const [bar] = useState(() => (typeof window === "undefined" ? undefined : nativeBar()));
  const visible = useNativeVisible(bar) && !inChat;
  // the tab just tapped, until its page has opened: telling the bar the old page meanwhile flicked the selection back
  const [pending, setPending] = useState<string>();
  useEffect(() => {
    if (!bar) return;
    const listening = bar.addListener("select", ({ id }) => {
      setPending(id);
      router.push(id);
    });
    return () => {
      void Promise.resolve(listening).then((h) => h.remove());
    };
  }, [bar, router]);
  // leaving the app's pages (signing out): the bar hides, keeping its tabs, so coming back doesn't rebuild them
  useEffect(
    () => () => {
      void bar?.set({ tabs: [], visible: false }).catch(() => {});
      document.documentElement.style.removeProperty("--tabs-h");
    },
    [bar],
  );
  if (pending && pending === here) setPending(undefined);
  const selected = pending ?? here;
  useEffect(() => {
    if (!bar) return;
    void bar
      .set({ tabs: MENU.map((m) => ({ id: m.href, title: m.label, icon: IPHONE_ICON[m.href]!, badge: m.href === "/home" && count ? String(count) : undefined })), selected, visible })
      // the page keeps clear of the bar's real height (globals.css --tabs-h)
      .then(({ height }) => height && document.documentElement.style.setProperty("--tabs-h", `${height}px`))
      .catch(() => {});
  }, [bar, count, selected, visible]);
  if (bar || inChat) return null;
  return (
    <nav aria-label="Main" className="bottom-tabs material absolute inset-x-0 bottom-0 z-20 border-t pb-(--safe-bottom) md:hidden">
      <div className="grid h-14 grid-cols-4">
        {MENU.map((m) => (
          <Link key={m.href} href={m.href} onClick={() => here !== m.href && haptic()} aria-current={here === m.href ? "page" : undefined} className={cn(TAB, here === m.href ? "text-primary" : "text-muted-foreground")}>
            <span className="relative rounded-full" data-tip={m.tip}>
              <m.icon />
              {m.href === "/home" && count > 0 && (
                <span className="absolute -top-1 -right-2.5 grid h-4 min-w-4 place-items-center rounded-full bg-warning px-1 text-[0.65rem] leading-none text-background">{count}</span>
              )}
            </span>
            {m.label}
          </Link>
        ))}
      </div>
    </nav>
  );
}
