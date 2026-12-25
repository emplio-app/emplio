"use client";

import type { Connection, TeamMember } from "@emplio/shared";
import { billingRow, CreditMeter } from "@cloud/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BlocksIcon, ChevronRightIcon, CircleHelpIcon, CompassIcon, CreditCardIcon, FolderIcon, ImportIcon, KeyRoundIcon, LightbulbIcon, LogOutIcon, type LucideIcon, MessageCircleIcon, SettingsIcon, SparklesIcon, UserPlusIcon, UsersIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { ChannelsDialog } from "@/components/chat/channels-dialog";
import { takeTour } from "@/components/chat/first-run";
import { IntegrationsDialog } from "@/components/chat/integrations-dialog";
import { MacNudge } from "@/components/chat/mac-nudge";
import { WhatsNewDialog } from "@/components/chat/new-version";
import { SettingsDialog } from "@/components/chat/settings-dialog";
import { Search } from "@/components/home/rows";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { api, useMe } from "@/lib/api";

// words: what else people call it, for the search. tip: the product tour points at it (first-run.tsx)
type Item = { name: string; icon: LucideIcon; go: string | (() => void); words: string; end?: string; tip?: string };
const ROW = "flex min-h-14 w-full cursor-pointer items-center gap-3.5 px-4 py-2 text-left text-lg font-medium transition-colors hover:bg-accent";

function Group({ items }: { items: Item[] }) {
  return (
    <div className="divide-y overflow-hidden rounded-2xl border bg-card">
      {items.map(({ name, icon: Icon, go, end, tip }) => {
        const inside = (
          <>
            <Icon className="size-5.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">{name}</span>
            {end && <span className="shrink-0 text-base font-normal text-muted-foreground">{end}</span>}
            <ChevronRightIcon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
          </>
        );
        return typeof go === "string" ? (
          <Link key={name} href={go} className={ROW} data-tip={tip} data-tip-side="bottom">
            {inside}
          </Link>
        ) : (
          <button key={name} type="button" onClick={go} className={ROW} data-tip={tip} data-tip-side="bottom">
            {inside}
          </button>
        );
      })}
    </div>
  );
}

// Everything that isn't work itself, in a few short groups
export function MorePage() {
  const { data: me } = useMe();
  const router = useRouter();
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<"apps" | "channels" | "settings" | "news" | null>(null);
  const shut = (o: boolean) => o || setOpen(null);
  const { data: team } = useQuery({ queryKey: ["team"], queryFn: () => api<TeamMember[]>("/team") });
  const { data: apps } = useQuery({ queryKey: ["connections"], queryFn: () => api<Connection[]>("/connections") });
  const logout = useMutation({
    mutationFn: () => api("/auth/logout", {}),
    // to the chat's sign-in step, in the apps too
    onSuccess: () => {
      router.replace("/chat?signin");
      queryClient.clear();
    },
  });
  const connected = Array.isArray(apps) ? apps.filter((a) => a.status === "active").length : 0;
  const firm = me?.workspaces[0];
  const plan = billingRow(firm?.role);
  const name = me?.user.name || firm?.name || "";
  const groups: Item[][] = [
    [
      { name: "Team", icon: UsersIcon, go: "/team", end: team && team.length > 1 ? String(team.length) : undefined, tip: "team", words: "invite add remove member staff employee people colleague access user" },
      { name: "WhatsApp and Telegram", icon: MessageCircleIcon, go: () => setOpen("channels"), tip: "m-channels", words: "phone number link message bot talk chat channel" },
      { name: "Apps", icon: BlocksIcon, go: () => setOpen("apps"), end: connected ? `${connected} connected` : undefined, tip: "m-apps", words: "connect disconnect gmail email mail calendar drive mcp integrations" },
      { name: "Website sign-ins", icon: KeyRoundIcon, go: "/logins", tip: "m-logins", words: "password login user id portal site gst income tax" },
    ],
    [
      { name: "What Emplio remembers", icon: LightbulbIcon, go: "/knowledge", tip: "memory", words: "knows knowledge memory notes rules brain" },
      { name: "Files", icon: FolderIcon, go: "/files", words: "documents pdf excel made download letterhead" },
      { name: "Add clients", icon: UserPlusIcon, go: "/clients/add", words: "new client customer import sheet excel photo" },
      { name: "Bring in from another AI", icon: ImportIcon, go: "/import", words: "chatgpt claude gemini import move" },
    ],
    [
      ...(plan ? [{ name: plan.label, icon: CreditCardIcon, go: plan.href, words: "billing pay payment invoice upgrade credits price subscription" }] : []),
      { name: "Settings", icon: SettingsIcon, go: () => setOpen("settings"), words: "account name language theme dark notifications delete profile approvals allowed switch business" },
    ],
    [
      { name: "What's new", icon: SparklesIcon, go: () => setOpen("news"), words: "changes updates version" },
      { name: "Show me around", icon: CompassIcon, go: () => takeTour(pathname, router.push), words: "product tour guide how" },
      { name: "Help", icon: CircleHelpIcon, go: () => window.open("https://docs.emplio.app", "_blank", "noopener"), words: "docs support how" },
      { name: "Sign out", icon: LogOutIcon, go: () => logout.mutate(), words: "log out logout leave" },
    ],
  ];
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const found = groups.flat().filter((i) => words.every((w) => `${i.name} ${i.words}`.toLowerCase().includes(w)));
  const list = groups.map((items) => (
    <div key={items[0]!.name} className="mt-5">
      <Group items={items} />
    </div>
  ));
  return (
    <div className="under-tabs min-h-0 flex-1 overflow-y-auto">
      <SidebarTrigger className="absolute top-3 left-3" />
      <div className="mx-auto w-full max-w-2xl px-5 pt-4 pb-4 md:pt-14">
        <h1 className="sr-only">More</h1>
        <div className="flex items-center gap-3.5 px-1 pt-2">
          <Avatar className="size-12">
            <AvatarFallback className="bg-primary/15 text-lg font-semibold text-primary">{[...name.trim()][0]?.toUpperCase()}</AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <p className="truncate text-lg leading-snug font-semibold">{name}</p>
            {name !== firm?.name && <p className="truncate text-muted-foreground">{firm?.name}</p>}
          </div>
        </div>
        <div className="mt-5">
          <Search label="Search settings" value={q} onChange={setQ} />
        </div>
        {/* nothing found: what there is to tap stays there */}
        {!words.length ? (
          <>
            <div className="mt-5 empty:hidden">
              <CreditMeter />
            </div>
            {list}
            <div className="mt-5 empty:hidden">
              <MacNudge />
            </div>
          </>
        ) : found.length ? (
          <div className="mt-5">
            <Group items={found} />
          </div>
        ) : (
          <>
            <p className="mt-5 text-lg text-muted-foreground">Nothing found. Is it one of these?</p>
            {list}
          </>
        )}
      </div>
      <IntegrationsDialog open={open === "apps"} onOpenChange={shut} />
      <ChannelsDialog open={open === "channels"} onOpenChange={shut} />
      <SettingsDialog open={open === "settings"} onOpenChange={shut} />
      <WhatsNewDialog open={open === "news"} onOpenChange={shut} />
    </div>
  );
}
