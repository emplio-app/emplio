"use client";

import type { Connection, TeamMember } from "@emplio/shared";
import { billingRow, CreditMeter } from "@cloud/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRightIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { ChannelsDialog } from "@/components/chat/channels-dialog";
import { takeTour } from "@/components/chat/first-run";
import { IntegrationsDialog } from "@/components/chat/integrations-dialog";
import { MacNudge } from "@/components/chat/mac-nudge";
import { WhatsNewDialog } from "@/components/chat/new-version";
import { SettingsDialog } from "@/components/chat/settings-dialog";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { api, useMe } from "@/lib/api";

const ROW = "flex min-h-14 w-full cursor-pointer items-center gap-3 border-b py-2.5 text-left last:border-b-0";

// Everything that isn't work itself, as one short list
export function MorePage() {
  const { data: me } = useMe();
  const router = useRouter();
  const pathname = usePathname();
  const queryClient = useQueryClient();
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
  const plan = billingRow(me?.workspaces[0]?.role);
  const row = (label: string, go: string | (() => void), about?: string, tip?: string) => {
    const inside = (
      <>
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{label}</span>
          {about && <span className="block truncate text-sm text-muted-foreground">{about}</span>}
        </span>
        <ChevronRightIcon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
      </>
    );
    return typeof go === "string" ? (
      <Link href={go} className={ROW} data-tip={tip} data-tip-side="bottom">
        {inside}
      </Link>
    ) : (
      <button type="button" onClick={go} className={ROW} data-tip={tip} data-tip-side="bottom">
        {inside}
      </button>
    );
  };
  return (
    <div className="under-tabs min-h-0 flex-1 overflow-y-auto">
      <SidebarTrigger className="absolute top-3 left-3" />
      <div className="mx-auto grid w-full max-w-2xl gap-8 px-4 pt-4 pb-4 md:pt-14">
        <div>
          <h1 className="pb-2 text-2xl font-semibold">More</h1>
          {row("Team", "/team", team && `${team.length} ${team.length === 1 ? "person" : "people"}`, "team")}
          {row("Apps", () => setOpen("apps"), connected ? `${connected} connected` : "Gmail, Drive and more", "m-apps")}
          {row("WhatsApp and Telegram", () => setOpen("channels"), "Talk to Emplio there too", "m-channels")}
          {row("Website sign-ins", "/logins", undefined, "m-logins")}
          {row("Files", "/files")}
          {row("What Emplio knows", "/knowledge", undefined, "memory")}
        </div>
        <div>
          <CreditMeter />
          {row("Bring in from another AI", "/import")}
          {plan && row(plan.label, plan.href)}
          {row("Settings", () => setOpen("settings"), me?.user.name ?? undefined)}
          {row("What's new", () => setOpen("news"))}
          {row("Product tour", () => takeTour(pathname, router.push))}
          {row("Help", () => window.open("https://docs.emplio.app", "_blank", "noopener"))}
          {row("Sign out", () => logout.mutate())}
        </div>
        <MacNudge />
      </div>
      <IntegrationsDialog open={open === "apps"} onOpenChange={shut} />
      <ChannelsDialog open={open === "channels"} onOpenChange={shut} />
      <SettingsDialog open={open === "settings"} onOpenChange={shut} />
      <WhatsNewDialog open={open === "news"} onOpenChange={shut} />
    </div>
  );
}
