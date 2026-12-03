"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, SendIcon, XIcon } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useConfirm } from "@/components/confirm";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";

type Link = { connected: boolean; url: string | null };
export type Channels = {
  phone: string | null;
  telegram: Link;
  whatsapp: Link;
};
type Name = "telegram" | "whatsapp";
export const channelsQueryKey = ["channels"];

// Other ways to talk to the AI employee than this web app: Telegram and WhatsApp now, calls later.
// The person's mobile number is how those recognise them.
export function ChannelsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Channels</DialogTitle>
          <DialogDescription>
            Talk to Emplio from your phone too. It can also message you there on
            its own, like when a report is ready.
          </DialogDescription>
        </DialogHeader>
        {open && <ChannelsPanel />}
      </DialogContent>
    </Dialog>
  );
}

// the number and the Telegram and WhatsApp links; also the welcome page's phone step
export function ChannelsPanel() {
  const queryClient = useQueryClient();
  const data = useQuery({
    queryKey: channelsQueryKey,
    queryFn: () => api<Channels>("/channels"),
    // linking happens in Telegram or WhatsApp; show it here once it's done
    refetchInterval: 5_000,
  });
  const [phone, setPhone] = useState<string | null>(null);
  // Connect pressed on a computer: a code for the phone, or a link for here
  const [linking, setLinking] = useState<Name | null>(null);
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: channelsQueryKey });
  const savePhone = useMutation({
    mutationFn: () =>
      api("/channels/phone", { phone: phone?.trim() || null }, "PUT"),
    onSuccess: () => {
      setPhone(null);
      void refresh();
    },
  });
  // people type the number and move on without pressing Save: it saves as they leave the box
  const dirty = phone !== null && phone.trim() !== (data.data?.phone ?? "");
  const saveIfChanged = () => {
    if (dirty && !savePhone.isPending) savePhone.mutate();
  };
  const disconnect = useMutation({
    mutationFn: (name: Name) => api(`/channels/${name}`, undefined, "DELETE"),
    onSettled: refresh,
  });
  const [confirmDialog, confirm] = useConfirm();
  const d = data.data;
  const shown = phone ?? d?.phone ?? "";

  return (
    <>
      {!d ? (
        <div className="grid gap-3">
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      ) : (
        <div className="grid gap-5">
          <form
            className="grid gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              savePhone.mutate();
            }}
          >
            <label htmlFor="phone" className="text-sm font-medium">
              Your mobile number
            </label>
            <div className="flex gap-2">
              <Input
                id="phone"
                type="tel"
                autoComplete="tel"
                placeholder="+91 98765 43210"
                value={shown}
                onChange={(e) => setPhone(e.target.value)}
                onBlur={saveIfChanged}
              />
              {dirty || savePhone.isPending ? (
                <Button type="submit" disabled={savePhone.isPending}>
                  {savePhone.isPending ? "Saving…" : "Save"}
                </Button>
              ) : (
                d.phone && (
                  <span className="inline-flex shrink-0 items-center gap-1 px-2 text-xs font-medium text-primary">
                    <CheckIcon className="size-3.5" /> Saved
                  </span>
                )
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              With the country code. Telegram and, later, calls know it&apos;s
              you by this number.
            </p>
            {savePhone.error && (
              <p className="text-sm text-destructive">
                {savePhone.error.message}
              </p>
            )}
          </form>

          {CHANNELS.map((c) => {
            const link = d[c.name];
            return (
              <div key={c.name} className="grid gap-3">
                <div className="flex items-center gap-3 rounded-xl border p-3">
                  {c.logo ? (
                    <img src={c.logo} className="size-10 shrink-0" alt="" />
                  ) : (
                    <div className="grid size-10 shrink-0 place-items-center rounded-lg bg-[#229ED9] text-white">
                      <SendIcon className="size-5" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium">{c.label}</div>
                    <div className="text-xs text-muted-foreground">
                      {link.connected ? c.connected : link.url ? c.howTo : "Not set up on this server yet."}
                    </div>
                  </div>
                  {link.connected ? (
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-primary">
                        <CheckIcon className="size-3.5" /> Connected
                      </span>
                      <button
                        type="button"
                        className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
                        onClick={() =>
                          confirm({
                            title: `Disconnect ${c.label}?`,
                            description: "You won't be able to message Emplio there, and it won't reach you there.",
                            action: "Disconnect",
                            onConfirm: () => disconnect.mutate(c.name),
                          })
                        }
                      >
                        Disconnect
                      </button>
                    </div>
                  ) : (
                    link.url && (
                      <Button
                        size="sm"
                        variant={linking === c.name ? "outline" : "default"}
                        onClick={() => {
                          saveIfChanged();
                          // a phone opens the app right here; a computer gets the choice below
                          if (matchMedia("(pointer: coarse)").matches) window.open(link.url!, "_blank", "noreferrer");
                          else setLinking(linking === c.name ? null : c.name);
                        }}
                      >
                        {linking === c.name ? "Close" : "Connect"}
                      </Button>
                    )
                  )}
                </div>
                {linking === c.name && !link.connected && link.url && (
                  <div className="grid gap-4 rounded-xl border p-4 animate-in fade-in slide-in-from-top-1 duration-200 sm:grid-cols-2">
                    <div className="flex flex-col items-center gap-2 text-center">
                      <QRCodeSVG value={link.url} size={132} marginSize={2} className="rounded-lg bg-white" />
                      <div className="text-sm font-medium">On your phone</div>
                      <p className="text-xs text-muted-foreground">{c.qr}</p>
                    </div>
                    <div className="flex flex-col items-center justify-center gap-2 border-t pt-4 text-center sm:border-t-0 sm:border-l sm:pt-0 sm:pl-4">
                      <div className="text-sm font-medium">On this computer</div>
                      <p className="text-xs text-muted-foreground">If {c.label} is on this computer, or open it in the browser.</p>
                      <Button size="sm" nativeButton={false} render={<a href={link.url} target="_blank" rel="noreferrer" />}>
                        Open {c.label}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {confirmDialog}
    </>
  );
}

const CHANNELS = [
  {
    name: "telegram",
    label: "Telegram",
    logo: null,
    connected: "Connected. Send /new there to start a fresh chat.",
    howTo: "Open the bot and press Start, or share your number with it.",
    qr: "Point the camera at this, open the link, and press Start.",
  },
  {
    name: "whatsapp",
    label: "WhatsApp",
    logo: "/logos/whatsapp.svg",
    connected: "Connected. Send /new there to start a fresh chat.",
    howTo: "Open the chat and send the message that's already typed in.",
    qr: "Point the camera at this, open the link, and send the message.",
  },
] as const;

// In the sidebar until Telegram or WhatsApp is connected: Emplio can only reach them in the web app without it.
// Closing it hides it for a week on this device.
const NUDGE_KEY = "telegram-nudge-hidden-until";
export function ChannelNudge() {
  const { data } = useQuery({ queryKey: channelsQueryKey, queryFn: () => api<Channels>("/channels") });
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(() => {
    try {
      return Number(localStorage.getItem(NUDGE_KEY)) > Date.now();
    } catch {
      return false;
    }
  });
  const hide = () => {
    setHidden(true);
    try {
      localStorage.setItem(NUDGE_KEY, String(Date.now() + 7 * 24 * 3600_000));
    } catch {}
  };
  // on a laptop there's no bot (the live server has it), but the card still shows, to see how it looks
  const bot = !!data?.telegram.url || !!data?.whatsapp?.url || process.env.NODE_ENV === "development";
  if (!data || !bot || data.telegram.connected || data.whatsapp?.connected || (hidden && !open)) return <ChannelsDialog open={open} onOpenChange={setOpen} />;
  return (
    <>
      <div className="relative mb-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 group-data-[collapsible=icon]:hidden">
        <button
          type="button"
          onClick={hide}
          aria-label="Hide for a week"
          className="absolute top-2 right-2 rounded p-0.5 text-muted-foreground hover:bg-amber-500/20 hover:text-foreground"
        >
          <XIcon className="size-3.5" />
        </button>
        <div className="flex items-center gap-2 pr-5">
          <img src="/logos/whatsapp.svg" className="size-7 shrink-0" alt="" />
          <div className="text-sm font-medium">Emplio on your phone</div>
        </div>
        <p className="mt-1.5 text-xs text-muted-foreground">
          Connect WhatsApp or Telegram to chat on the go and get reports and reminders there.
        </p>
        <Button size="sm" className="mt-2.5 h-7 w-full" onClick={() => setOpen(true)}>
          Connect your phone
        </Button>
      </div>
      <ChannelsDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
