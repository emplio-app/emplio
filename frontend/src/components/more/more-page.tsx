"use client";

import type { Connection, TeamMember } from "@emplio/shared";
import { CreditMeter } from "@cloud/client";
import { useQuery } from "@tanstack/react-query";
import { ChevronRightIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { MacNudge } from "@/components/chat/mac-nudge";
import { Search } from "@/components/home/rows";
import { type Item, useMoreItems } from "@/components/more/more-items";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { api, useMe } from "@/lib/api";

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
  const [q, setQ] = useState("");
  const { data: team } = useQuery({ queryKey: ["team"], queryFn: () => api<TeamMember[]>("/team") });
  const { data: apps } = useQuery({ queryKey: ["connections"], queryFn: () => api<Connection[]>("/connections") });
  const connected = Array.isArray(apps) ? apps.filter((a) => a.status === "active").length : 0;
  const firm = me?.workspaces[0];
  const name = me?.user.name || firm?.name || "";
  const { groups, settings, dialogs } = useMoreItems({ team: team && team.length > 1 ? String(team.length) : undefined, apps: connected ? `${connected} connected` : undefined });
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const found = [...groups.flat(), ...settings].filter((i) => words.every((w) => `${i.name} ${i.words}`.toLowerCase().includes(w)));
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
      {dialogs}
    </div>
  );
}
