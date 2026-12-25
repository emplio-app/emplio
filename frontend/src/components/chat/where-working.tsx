"use client";

// Where Emplio works for this person right now: their own Mac or PC (its app is on) or the cloud. A small icon in the
// chat's header; a tap says it in words.
import { useQuery } from "@tanstack/react-query";
import { CloudIcon, DownloadIcon, LaptopIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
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
  const says = mine ? `Currently working on your ${mine}.` : "Currently working in the cloud.";
  return (
    <Popover>
      <PopoverTrigger
        aria-label={says}
        title={says}
        className="inline-flex h-7 items-center max-md:hidden gap-1.5 px-1 text-xs text-muted-foreground"
      >
        <Icon className="size-3.5" />
        <span className="max-sm:sr-only">{label}</span>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="end" className="w-auto max-w-64 text-xs">
        <p className="font-medium">{says}</p>
        {!mine && <p className="mt-1 text-muted-foreground">Open the Emplio app on your computer to have it work there.</p>}
        {!mine && (
          <Button size="sm" variant="outline" className="mt-2 w-full" nativeButton={false} render={<a href="/downloads" target="_blank" rel="noopener" />}>
            <DownloadIcon />
            Download the app
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}
