"use client";

// Where Emplio works for this person right now: their own Mac or PC (its app is on) or the cloud. A small icon in the
// chat's header, with a green dot while a reply is running; a tap says it in words.
import { useQuery } from "@tanstack/react-query";
import { CloudIcon, LaptopIcon } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { api } from "@/lib/api";

export function WhereWorking({ busy }: { busy: boolean }) {
  const { data } = useQuery({
    queryKey: ["devices", "working"],
    queryFn: () => api<{ platform: string | null }>("/devices/working"),
    refetchInterval: 30_000,
  });
  if (!data) return null;
  const mine = data.platform === "darwin" ? "Mac" : data.platform === "win32" ? "PC" : null;
  const Icon = mine ? LaptopIcon : CloudIcon;
  const label = mine ? `Your ${mine}` : "Cloud";
  const says = mine
    ? `Emplio ${busy ? "is working" : "works"} on your ${mine}.`
    : `Emplio ${busy ? "is working" : "works"} in the cloud. Open the Emplio app on your computer to have it work there.`;
  return (
    <Popover>
      <PopoverTrigger
        aria-label={says}
        title={says}
        className="inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs text-muted-foreground transition hover:bg-accent hover:text-foreground"
      >
        <span className="relative">
          <Icon className="size-3.5" />
          {busy && <span className="absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-emerald-500 ring-2 ring-background" />}
        </span>
        <span className="max-sm:sr-only">{label}</span>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="end" className="w-auto max-w-64 text-xs">
        {says}
      </PopoverContent>
    </Popover>
  );
}
