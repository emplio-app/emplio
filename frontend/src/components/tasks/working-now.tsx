"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { useConfirm } from "@/components/confirm";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";

// The Tasks page's "Working now": what Emplio is doing right now, wherever it was asked (the owner and admins see the
// whole business, others their own), each with Stop. Dec 10: a WhatsApp send started in one chat couldn't be stopped
// from another, and four messages went out after "stop".
type Working = { id: string; name: string; agent: string; status: "working" | "asking"; chatId: string | null; by: string | null; startedAt: string };

const ago = (iso: string) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  return m < 1 ? "just now" : m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`;
};

export function WorkingNow() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const working = useQuery({ queryKey: ["working"], queryFn: () => api<Working[]>("/working"), refetchInterval: 5000 });
  const stop = useMutation({
    mutationFn: (w: Working) => api(`/jobs/${w.id}/stop`, {}),
    onSuccess: (_, w) => toast.success(`Stopped: ${w.name}`),
    onError: (error) => toast.error(error.message),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["working"] }),
  });
  // asks first (Dec 14): one tap shouldn't end work that's half done
  const [stopDialog, confirmStop] = useConfirm();
  const list = working.data ?? [];
  if (!list.length) return null;
  return (
    <section aria-label="Working now" className="grid gap-1">
      {stopDialog}
      <h2 className="px-2 pb-1 font-sans text-sm font-normal tracking-normal text-muted-foreground">Working now · {list.length}</h2>
      <ul className="grid">
        {list.map((w) => (
          <li key={w.id} className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-muted/50">
            <span aria-hidden className={w.status === "working" ? "size-2 shrink-0 animate-pulse rounded-full bg-primary" : "size-2 shrink-0 rounded-full bg-amber-500"} />
            <button type="button" className="grid min-w-0 flex-1 text-left" onClick={() => w.chatId && router.push(`/chat/${w.chatId}?from=tasks`)}>
              <span className="truncate text-sm">{w.name}</span>
              <span className="truncate text-xs text-muted-foreground">
                {w.status === "asking" ? "Waiting on an answer" : "Working"} · {ago(w.startedAt)}
                {w.by && ` · started by ${w.by}`}
              </span>
            </button>
            <Button size="sm" variant="outline" className="rounded-full" disabled={stop.isPending && stop.variables?.id === w.id} onClick={() =>
                confirmStop({
                  title: `Stop "${w.name}"?`,
                  description: "Emplio stops this now, along with anything it started. Work already finished stays.",
                  action: "Stop",
                  onConfirm: () => stop.mutate(w),
                })
              }>
              Stop
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
