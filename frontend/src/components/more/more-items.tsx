"use client";

import { billingRow } from "@cloud/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { BlocksIcon, CircleHelpIcon, CompassIcon, CreditCardIcon, FolderIcon, ImportIcon, KeyRoundIcon, LightbulbIcon, LogOutIcon, type LucideIcon, MessageCircleIcon, SettingsIcon, SparklesIcon, UserPlusIcon, UsersIcon } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { ChannelsDialog } from "@/components/chat/channels-dialog";
import { takeTour } from "@/components/chat/first-run";
import { IntegrationsDialog } from "@/components/chat/integrations-dialog";
import { WhatsNewDialog } from "@/components/chat/new-version";
import { SettingsDialog } from "@/components/chat/settings-dialog";
import { api, useMe } from "@/lib/api";

// words: what else people call it, for the search. tip: the product tour points at it (first-run.tsx)
export type Item = { name: string; icon: LucideIcon; go: string | (() => void); words: string; end?: string; tip?: string };

// What's under More, in its groups, and each row of Settings: for the More page and the search over everything
// (search-everything.tsx). dialogs: what some of them open, to put on the page that lists them
export function useMoreItems(ends: { team?: string; apps?: string } = {}) {
  const { data: me } = useMe();
  const router = useRouter();
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState<"apps" | "channels" | "settings" | "news" | null>(null);
  // the row of Settings to open it at
  const [at, setAt] = useState<string>();
  const shut = (o: boolean) => o || setOpen(null);
  const logout = useMutation({
    mutationFn: () => api("/auth/logout", {}),
    // to the chat's sign-in step, in the apps too
    onSuccess: () => {
      router.replace("/chat?signin");
      queryClient.clear();
    },
  });
  const role = me?.workspaces[0]?.role;
  const plan = billingRow(role);
  const setting = (name: string, id: string, words: string): Item => ({ name, icon: SettingsIcon, go: () => (setAt(id), setOpen("settings")), words, end: "Settings" });
  const groups: Item[][] = [
    [
      { name: "Team", icon: UsersIcon, go: "/team", end: ends.team, tip: "team", words: "invite add remove member staff employee people colleague access user" },
      { name: "WhatsApp and Telegram", icon: MessageCircleIcon, go: () => setOpen("channels"), tip: "m-channels", words: "phone number link message bot talk chat channel" },
      { name: "Apps", icon: BlocksIcon, go: () => setOpen("apps"), end: ends.apps, tip: "m-apps", words: "connect disconnect gmail email mail calendar drive mcp integrations" },
      { name: "Website sign-ins", icon: KeyRoundIcon, go: "/logins", tip: "m-logins", words: "password login user id portal site gst income tax" },
    ],
    [
      { name: "What Emplio knows", icon: LightbulbIcon, go: "/knowledge", tip: "memory", words: "knows knowledge memory notes rules brain" },
      { name: "Files", icon: FolderIcon, go: "/files", words: "documents pdf excel made download letterhead" },
      { name: "Add clients", icon: UserPlusIcon, go: "/clients/add", words: "new client customer import sheet excel photo" },
      { name: "Bring in from another AI", icon: ImportIcon, go: "/import", words: "chatgpt claude gemini import move" },
    ],
    [
      ...(plan ? [{ name: plan.label, icon: CreditCardIcon, go: plan.href, words: "billing pay payment invoice upgrade credits price subscription" }] : []),
      { name: "Settings", icon: SettingsIcon, go: () => (setAt(undefined), setOpen("settings")), words: "account name language theme dark notifications delete profile approvals allowed switch business phone mobile" },
    ],
    [
      { name: "What's new", icon: SparklesIcon, go: () => setOpen("news"), words: "changes updates version" },
      { name: "Show me around", icon: CompassIcon, go: () => takeTour(pathname, router.push), words: "product tour guide how" },
      { name: "Help", icon: CircleHelpIcon, go: () => window.open("https://docs.emplio.app", "_blank", "noopener"), words: "docs support how" },
      { name: "Sign out", icon: LogOutIcon, go: () => logout.mutate(), words: "log out logout leave" },
    ],
  ];
  const settings: Item[] = [
    setting("Your name", "your-name", "my profile account email"),
    setting("Light or dark", "setting-theme", "theme mode night colour color appearance"),
    ...(role && role !== "member"
      ? [
          setting("Business name", "business-name", "company firm rename"),
          setting("Kind of work", "business-kind", "business type industry profession"),
          setting("Morning brief and evening report", "setting-briefs", "daily summary check-in notifications"),
        ]
      : []),
  ];
  const dialogs = (
    <>
      <IntegrationsDialog open={open === "apps"} onOpenChange={shut} />
      <ChannelsDialog open={open === "channels"} onOpenChange={shut} />
      <SettingsDialog open={open === "settings"} onOpenChange={shut} at={at} />
      <WhatsNewDialog open={open === "news"} onOpenChange={shut} />
    </>
  );
  return { groups, settings, dialogs };
}
