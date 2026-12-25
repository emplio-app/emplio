"use client";

import type { NextStep, Task } from "@emplio/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeftIcon, ChevronRightIcon, MessageSquareIcon, PencilIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { api, recordsQueryKey, tasksQueryKey } from "@/lib/api";
import { daysAway } from "@/lib/when";
import { cn } from "@/lib/utils";

// The Tasks page's "Needs you": one card at a time for each thing waiting on this person (Emplio's question, its work
// to check, an OK in its chat, their own task due), with the answers to tap. A tap or a few typed words and the next
// card comes up; the task carries on in its own chat (backend tasks.ts answerTask).

const OK = "your OK: ";
type Kind = "ok" | "answer" | "check" | "mine";
const kindOf = (t: Task): Kind =>
  t.assigneeId ? "mine" : t.status === "review" ? "check" : t.waitingOn?.startsWith(OK) ? "ok" : "answer";
const LABEL: Record<Kind, string> = { ok: "Needs your OK", answer: "Needs your answer", check: "Ready to check", mine: "Yours" };

// bare: under its own heading already (Home's tab)
export function NeedsYou({ items, onDone, onTomorrow, onDetails, bare }: { bare?: boolean; items: Task[]; onDone: (t: Task) => void; onTomorrow: (t: Task) => void; onDetails: (t: Task) => void }) {
  // skipped go to the back (Previous brings the back one round again); answered leave at once, before the list catches up
  const [rank, setRank] = useState<Record<string, number>>({});
  const [gone, setGone] = useState<string[]>([]);
  const deck = items.filter((t) => !gone.includes(t.id)).sort((a, b) => (rank[a.id] ?? 0) - (rank[b.id] ?? 0));
  const ranks = Object.values(rank);
  const t = deck[0];
  if (!t) return null;
  const leave = (id: string) => setGone((g) => [...g, id]);
  const skip = () => setRank((r) => ({ ...r, [t.id]: Math.max(0, ...ranks) + 1 }));
  // the one at the back comes to the front again
  const back = () => {
    const last = deck.at(-1);
    if (last && last !== t) setRank((r) => ({ ...r, [last.id]: Math.min(0, ...ranks) - 1 }));
  };
  return (
    <section aria-label="Needs you" className="grid gap-2">
      <div className="flex items-center justify-between">
        <h2 className="px-2 font-sans text-sm font-medium tracking-normal max-md:px-1">{bare ? (deck.length > 1 ? `1 of ${deck.length}` : "") : `Needs you · ${deck.length}`}</h2>
        {deck.length > 1 && (
          <div className="flex items-center gap-1 text-xs text-muted-foreground">
            <Button variant="ghost" size="icon-xs" aria-label="Previous" onClick={back}>
              <ChevronLeftIcon />
            </Button>
            <Button variant="ghost" size="icon-xs" aria-label="Next" onClick={skip}>
              <ChevronRightIcon />
            </Button>
          </div>
        )}
      </div>
      <div className="relative">
        {/* the cards behind, as an edge or two: there's more to go through */}
        {deck.length > 1 && <div aria-hidden className="absolute inset-x-4 -bottom-2 h-4 rounded-b-xl border border-t-0 bg-muted/60" />}
        <DecisionCard key={t.id} t={t} onLeave={() => leave(t.id)} onSkip={deck.length > 1 ? skip : undefined} onDone={onDone} onTomorrow={onTomorrow} onDetails={onDetails} />
      </div>
    </section>
  );
}

function DecisionCard({ t, onLeave, onSkip, onDone, onTomorrow, onDetails }: { t: Task; onLeave: () => void; onSkip?: () => void; onDone: (t: Task) => void; onTomorrow: (t: Task) => void; onDetails: (t: Task) => void }) {
  const kind = kindOf(t);
  const router = useRouter();
  const queryClient = useQueryClient();
  const [typing, setTyping] = useState(false);
  const [words, setWords] = useState("");
  // Emplio's question and answers, written once and kept (backend taskAsk)
  const ask = useQuery({
    queryKey: ["task-ask", t.id, t.updatedAt],
    queryFn: () => api<{ card: NextStep | null }>(`/tasks/${t.id}/ask`),
    enabled: kind === "answer",
    staleTime: Infinity,
  });
  const card = ask.data?.card ?? null;
  const answer = useMutation({
    mutationFn: (text: string) => api<Task>(`/tasks/${t.id}/answer`, { text }),
    onMutate: onLeave,
    onSuccess: () => toast("Sent. Emplio is on it", { description: t.title }),
    onError: (e) => toast.error("Couldn't send it", { description: String((e as Error).message ?? e) }),
    onSettled: () => Promise.all([queryClient.invalidateQueries({ queryKey: tasksQueryKey }), queryClient.invalidateQueries({ queryKey: recordsQueryKey })]),
  });
  // its own chat; an older one gets one now
  const open = async () => {
    const chat = t.workConversationId ?? (await api<{ chatId: string | null }>(`/tasks/${t.id}/chat`, {})).chatId;
    if (chat) router.push(`/chat/${chat}`);
  };
  const late = t.dueAt && daysAway(t.dueAt) < 0;
  const said = kind === "ok" ? t.waitingOn!.slice(OK.length) : kind === "mine" ? t.notes : (card?.summary ?? t.summary ?? t.waitingOn);
  const question = kind === "ok" ? "Have a look and allow it in its chat." : kind === "check" ? "Does this look right?" : kind === "mine" ? null : card?.question;
  const send = () => words.trim() && answer.mutate(words.trim());
  const buttons = card?.buttons ?? [];

  return (
    <Card className="relative gap-3 shadow-sm animate-in fade-in slide-in-from-right-4 duration-200 motion-reduce:animate-none">
      <CardHeader className="gap-1 px-4">
        <p className={cn("text-xs text-muted-foreground", (kind === "ok" || kind === "answer" || late) && "text-warning")}>
          {kind === "mine" ? (late ? "Late" : "Due today") : LABEL[kind]}
          {t.clientName && ` · ${t.clientName}`}
          {t.agentName && ` · ${t.agentName}`}
        </p>
        <CardTitle className="text-base leading-snug">{t.title}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3 px-4">
        {said && <p className="line-clamp-3 text-sm text-muted-foreground first-letter:uppercase">{said}</p>}
        {ask.isPending && ask.fetchStatus !== "idle" ? (
          <div className="grid gap-2">
            <Skeleton className="h-4 w-2/3" />
            <div className="flex gap-2">
              <Skeleton className="h-8 w-28 rounded-full" />
              <Skeleton className="h-8 w-24 rounded-full" />
            </div>
          </div>
        ) : (
          <>
            {question && <p className="text-sm font-medium">{question}</p>}
            {!typing && (
              <div className="flex flex-wrap gap-2">
                {kind === "check" && (
                  <Button size="sm" className="rounded-full" onClick={() => (onLeave(), onDone(t))}>
                    Looks good
                  </Button>
                )}
                {kind === "ok" && (
                  <Button size="sm" className="rounded-full" onClick={open}>
                    Open to allow
                  </Button>
                )}
                {kind === "mine" && (
                  <>
                    <Button size="sm" className="rounded-full" onClick={() => (onLeave(), onDone(t))}>
                      Mark done
                    </Button>
                    <Button size="sm" variant="outline" className="rounded-full" onClick={() => (onLeave(), onTomorrow(t))}>
                      Tomorrow
                    </Button>
                  </>
                )}
                {/* nothing to tap (it asks for something only words can give): typing is the way */}
                {kind === "answer" && !buttons.length && (
                  <Button size="sm" className="rounded-full" onClick={() => setTyping(true)}>
                    Reply
                  </Button>
                )}
                {buttons.map((b, i) => (
                  <Button key={b} size="sm" variant={i === 0 && kind === "answer" ? "default" : "outline"} className="h-auto min-h-8 max-w-full rounded-full py-1.5 text-left whitespace-normal" disabled={answer.isPending} onClick={() => answer.mutate(b)}>
                    {b}
                  </Button>
                ))}
              </div>
            )}
            {typing && (
              <form className="grid gap-2" onSubmit={(e) => (e.preventDefault(), send())}>
                <Textarea
                  autoFocus
                  value={words}
                  onChange={(e) => setWords(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) (e.preventDefault(), send());
                    if (e.key === "Escape") setTyping(false);
                  }}
                  placeholder={kind === "check" ? "What should change?" : "Your answer"}
                  className="min-h-16"
                />
                <div className="flex justify-end gap-2">
                  <Button type="button" size="sm" variant="ghost" onClick={() => setTyping(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" size="sm" disabled={!words.trim() || answer.isPending}>
                    Send
                  </Button>
                </div>
              </form>
            )}
          </>
        )}
      </CardContent>
      {!typing && (
        <CardFooter className="gap-1 bg-transparent px-2 py-1.5">
          {(kind === "check" || (kind === "answer" && buttons.length > 0)) && (
            <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => setTyping(true)}>
              <PencilIcon />
              {kind === "check" ? "Change" : "Reply"}
            </Button>
          )}
          <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => (kind === "mine" ? onDetails(t) : open())}>
            <MessageSquareIcon />
            {kind === "mine" ? "Details" : "Open"}
          </Button>
          {onSkip && (
            <Button size="sm" variant="ghost" className="ml-auto text-muted-foreground" onClick={onSkip}>
              Skip
            </Button>
          )}
        </CardFooter>
      )}
    </Card>
  );
}
