"use client";

import type { Note } from "@emplio/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BookmarkIcon } from "lucide-react";
import { useEffect } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { api, savedJobsQueryKey } from "@/lib/api";

// What Emplio remembered since the person's last message, where it went, and Undo (backend notes.ts); a job it kept on Home
// too. seen: how many messages there are: a job's result comes while nothing is being written here
export function SavedNotes({ chatId, busy, seen }: { chatId: string; busy: boolean; seen: number }) {
  const queryClient = useQueryClient();
  const key = ["notes", chatId];
  const { data } = useQuery({ queryKey: key, queryFn: () => api<Note[]>(`/conversations/${chatId}/notes`) });
  // a reply just ended: it may have saved one
  useEffect(() => {
    if (!busy) void queryClient.invalidateQueries({ queryKey: ["notes", chatId] });
  }, [busy, chatId, queryClient, seen]);
  return (busy ? [] : (data ?? [])).map((n) => (
    <div key={n.id} className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
      <BookmarkIcon className="size-3.5 shrink-0" />
      <span className="min-w-0 truncate" title={n.text}>
        {n.job === "changed" ? "Updated on" : "Saved to"} <span className="font-medium text-foreground">{n.place}</span>: {n.text}
      </span>
      <Button
        size="xs"
        variant="ghost"
        className="shrink-0 pointer-coarse:h-9"
        onClick={() =>
          void api(`/${n.job ? "saved-jobs" : "notes"}/${n.id}/undo`, {})
            .then(() => {
              queryClient.setQueryData<Note[]>(key, (old) => old?.filter((o) => o.id !== n.id));
              if (n.job) void queryClient.invalidateQueries({ queryKey: savedJobsQueryKey });
            })
            .catch((e: Error) => toast.error(e.message))
        }
      >
        Undo
      </Button>
    </div>
  ));
}
