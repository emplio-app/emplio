"use client";

import { useQuery } from "@tanstack/react-query";
import type { JobSummary } from "@emplio/shared";
import { CreditMeter } from "@cloud/client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { FirmSwitch, SearchButton } from "@/components/chat/firm";
import { RecentInMenu } from "@/components/chat/recent";
import { Sidebar, SidebarContent, SidebarFooter, SidebarHeader, SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem, SidebarRail } from "@/components/ui/sidebar";
import { api, useConversations, useLiveEvents } from "@/lib/api";
import { useDoneSound } from "@/lib/done-sound";
import { MENU, menuAt } from "@/lib/menu";
import { useNeeds } from "@/lib/needs";
import { cn } from "@/lib/utils";

// On a computer. Always mounted, on a phone too: it keeps the app's lists live and chimes when work finishes.
export function AppSidebar() {
  const pathname = usePathname();
  const here = menuAt(pathname);
  const { data: conversations } = useConversations();
  const { count } = useNeeds();
  useLiveEvents();
  const { data: jobs } = useQuery({
    queryKey: ["jobs"],
    queryFn: () => api<JobSummary[]>("/jobs"),
    refetchInterval: (q) => (q.state.data?.some((j) => j.status === "working") ? 3000 : false),
  });
  // a chime when a reply or a job finishes while they're away from Emplio
  useDoneSound(conversations);
  useDoneSound(jobs?.map((j) => ({ id: j.id, running: j.status === "working" })));
  return (
    <Sidebar collapsible="offcanvas">
      <SidebarHeader className="flex-row items-center justify-between gap-1 px-2 pt-3">
        <FirmSwitch />
        <SearchButton />
      </SidebarHeader>
      <SidebarContent>
        <SidebarMenu className="px-2">
          {MENU.map((m) => (
            <SidebarMenuItem key={m.href}>
              <SidebarMenuButton isActive={here === m && !/^\/chats?(\/|$)/.test(pathname)} data-tip={m.tip} data-tip-side="right" render={<Link href={m.href} />} className="h-10 text-[0.95rem] font-medium">
                <m.icon />
                {m.label}
              </SidebarMenuButton>
              {m.href === "/home" && count > 0 && (
                <SidebarMenuBadge className="top-2.5! min-w-5 rounded-full bg-warning px-1.5 text-background peer-hover/menu-button:text-background peer-data-active/menu-button:text-background" aria-label={`${count} ${count === 1 ? "needs" : "need"} you`}>
                  {count}
                </SidebarMenuBadge>
              )}
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
        <RecentInMenu />
      </SidebarContent>
      <SidebarFooter className="p-3">
        <CreditMeter />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

export function RenameInput({ initial, onDone, className }: { initial: string; onDone: (title: string) => void; className?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <input
      autoFocus
      aria-label="Chat title"
      maxLength={80}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={() => onDone(value.trim())}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") onDone(initial);
      }}
      className={cn("outline-none focus-visible:ring-2 focus-visible:ring-ring/50", className)}
    />
  );
}
