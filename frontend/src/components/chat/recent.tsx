"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { PlusIcon } from "lucide-react";
import { useDraft } from "@/components/chat/draft";
import { Button } from "@/components/ui/button";
import { SidebarGroup, SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { Spinner } from "@/components/ui/spinner";
import { still, useRecent, type Recent } from "@/lib/recent";
import { cn } from "@/lib/utils";

// What a row says at its end without reading: working, waiting on them, something new
export const Mark = ({ item }: { item: Recent }) =>
  item.state === "doing" ? (
    <Spinner className="size-4 shrink-0 text-muted-foreground" aria-label={item.label} />
  ) : item.state === "needs" || item.state === "new" ? (
    <span className={cn("size-2 shrink-0 rounded-full", item.state === "needs" ? "bg-warning" : "bg-primary")} role="img" aria-label={item.label} />
  ) : null;

// its name, and for a job who it's for and how it's going
export const Lines = ({ item }: { item: Recent }) => (
  <span className="min-w-0 flex-1 text-left">
    <span className="block truncate">{item.title}</span>
    {item.task && <span className={cn("block truncate text-xs font-normal", item.state === "needs" ? "text-warning" : "text-muted-foreground")}>{[item.client, item.label].filter(Boolean).join(" · ")}</span>}
  </span>
);

// On a computer, under the menu
export function RecentInMenu() {
  const pathname = usePathname();
  const router = useRouter();
  const { newDraft } = useDraft();
  const { main, items } = useRecent();
  return (
    <SidebarGroup className="pt-4">
      <SidebarGroupLabel className="justify-between pr-0">
        Recent
        <Button variant="ghost" size="icon" className="size-8 text-muted-foreground" aria-label="New chat" title="New chat" onClick={() => (newDraft(), router.push("/chat"))}>
          <PlusIcon />
        </Button>
      </SidebarGroupLabel>
      <SidebarMenu>
        {[...(main ? [main] : []), ...items.filter(still(pathname)).slice(0, 12)].map((r) => (
          <SidebarMenuItem key={r.id}>
            <SidebarMenuButton isActive={pathname === `/chat/${r.id}`} render={<Link href={`/chat/${r.id}`} />} className="h-auto min-h-9 py-1.5">
              <Lines item={r} />
              <Mark item={r} />
            </SidebarMenuButton>
          </SidebarMenuItem>
        ))}
        <SidebarMenuItem>
          <SidebarMenuButton isActive={pathname === "/chats"} render={<Link href="/chats" />} className="h-9 text-muted-foreground">
            See all
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
    </SidebarGroup>
  );
}

// On a phone, under a new chat's box
export function RecentOnPhone() {
  const { main, items } = useRecent();
  return (
    <section className="mt-8 md:hidden" aria-label="Recent">
      <h3 className="font-sans text-sm font-medium tracking-normal text-muted-foreground">Recent</h3>
      {[...(main ? [main] : []), ...items.filter(still("")).slice(0, 5)].map((r) => (
        <Link key={r.id} href={`/chat/${r.id}`} className="flex min-h-14 items-center gap-3 border-b py-2 font-medium">
          <Lines item={r} />
          <Mark item={r} />
        </Link>
      ))}
      <Link href="/chats" className="flex min-h-12 items-center text-muted-foreground">
        See all
      </Link>
    </section>
  );
}
