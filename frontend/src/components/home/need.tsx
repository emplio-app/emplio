"use client";

import type { Approval, AskCard, ConnectCard as App, MadeFile, NextStep, SaveLoginCard, Task } from "@emplio/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, ChevronRightIcon, ListTodoIcon, type LucideIcon, MessageCircleQuestionMarkIcon, MessagesSquareIcon, SearchCheckIcon, SendIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useOpenFile } from "@/components/files/file-viewer";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Allow, AllowAll, answerAll, Options, Questions, Quiet, Reply, Round, Row, Small, Title, together, wide } from "@/components/chat/answer-bar";
import { stillWaiting } from "@/components/chat/approval-card";
import { imageHref } from "@/components/chat/attachments";
import { ChatSendContext, ConnectCard } from "@/components/chat/connect-card";
import { FileTypeIcon, kindOf as fileKind } from "@/components/files/file-viewer";
import { many } from "@/components/home/rows";
import { savedWords, SignInBoxes, signInTitle } from "@/components/logins/save-login";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api, approvalsQueryKey, conversationsQueryKey, recordsQueryKey, tasksQueryKey } from "@/lib/api";
import { haptic } from "@/lib/haptics";
import type { useNeeds } from "@/lib/needs";
import { batchHref, batchOf, doneOf, headline } from "@/lib/recent";
import { cn } from "@/lib/utils";
import { dayText, daysAway } from "@/lib/when";

const OK = "your OK: ";
// it stopped without finishing or asking (backend tasks.ts): what it said last, and carry on or call it done
const STOPPED = /^a (look from|fix:)/;
type Kind = "ok" | "answer" | "check" | "read" | "mine";
const ICONS: Record<Kind, LucideIcon> = { ok: SendIcon, answer: MessageCircleQuestionMarkIcon, check: SearchCheckIcon, read: CheckIcon, mine: ListTodoIcon };
// lead: what it is, as it's called everywhere. below: whose it is, else what it needs
type Item = { id: string; group: string; kind: Kind; lead: string; client: string | null; below: string; at: string; chat: string | null; task?: Task };

const kindOf = (t: Task): Kind => (t.assigneeId ? "mine" : t.status === "review" ? (t.toCheck ? "check" : "read") : t.waitingOn?.startsWith(OK) ? "ok" : "answer");
const SAID: Record<Kind, string> = { ok: "Needs your OK", answer: "Has a question", check: "Ready to check", read: "Done", mine: "Yours to do" };
type Needs = Pick<ReturnType<typeof useNeeds>, "tasks" | "chats">;
const itemsOf = ({ tasks, chats }: Needs): Item[] => [
  ...tasks.map((t) => {
    const kind = kindOf(t);
    return { id: t.id, group: `${t.job ?? t.id} ${kind}`, kind, lead: t.title, client: t.clientName, below: t.clientName ?? SAID[kind], at: t.assigneeId ? (t.dueAt ?? t.updatedAt) : t.updatedAt, chat: t.workConversationId, task: t };
  }),
  ...chats.map((c) => ({ id: c.id, group: c.id, kind: "ok" as const, lead: c.title, client: null, below: SAID.ok, at: c.updatedAt, chat: c.id })),
];
const stamp = (iso: string) => (daysAway(iso) === 0 && iso.length > 10 ? new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : dayText(iso));

// how many lines it takes on Home
export const needLines = (needs: Needs) => new Set(itemsOf(needs).map((i) => i.group)).size;

// Needs you: one card open, the rest a short line each. Done with one, the next opens by itself; another one is a tap
// away. The same need for many clients is one line, gone through one by one. max: this many lines, all: every task, for how
// far the others of a job for many clients are
export function Need({ needs, max = Infinity, all = [] }: { needs: Needs; max?: number; all?: Task[] }) {
  // answered: gone at once, before the lists catch up. One that needs them again later comes back as newer
  const [gone, setGone] = useState<Record<string, string>>({});
  const items = itemsOf(needs).filter((i) => gone[i.id] !== i.at);
  const groups = [...Map.groupBy(items, (i) => i.group)];
  // stays on what's open: something newer coming in on top never shuts a card they're typing in
  const [open, setOpen] = useState<string>();
  const [id, setId] = useState<string>();
  // they've tapped or answered one: until then the page stays where it opened
  const [moved, setMoved] = useState(false);
  const [key, group] = groups.find(([k]) => k === open) ?? groups[0] ?? [];
  if (!key || !group) return null;
  const at = Math.max(0, group.findIndex((i) => i.id === id));
  const item = group[at]!;
  if (key !== open) setOpen(key);
  if (item.id !== id) setId(item.id);
  const batch = item.task ? all.filter((t) => batchOf(t) === batchOf(item.task!)) : [];
  return groups.slice(0, Math.max(max, 1)).map(([k, g]) =>
    k === key ? (
      <One
        key={`${item.id} ${item.at}`}
        item={item}
        foot={
          batch.length > 1 && (
            <Link href={batchHref(batchOf(item.task!))} className="-my-1.5 flex min-h-11 items-center gap-1 self-start text-sm text-muted-foreground hover:text-foreground">
              {many(batch.length, "client")}, {doneOf(batch)}
              <ChevronRightIcon className="size-4" />
            </Link>
          )
        }
        bring={moved}
        leave={(back) => (setMoved(true), setGone(({ [item.id]: _, ...rest }) => (back ? rest : { ...rest, [item.id]: item.at })))}
        more={
          g.length > 1 && (
            <Button variant="ghost" type="button" className="-mr-2 h-11 shrink-0 gap-0.5 px-3 text-sm font-medium text-muted-foreground" aria-label="Next client" onClick={() => (setMoved(true), setId(g[(at + 1) % g.length]!.id))}>
              {at + 1} of {g.length}
              <ChevronRightIcon className="size-4" />
            </Button>
          )
        }
      />
    ) : (
      <Button key={k} variant="ghost" className="h-auto min-h-15 w-full justify-start gap-3 rounded-none border-0 border-b border-border px-4 py-2 text-left whitespace-normal hover:bg-transparent dark:hover:bg-transparent" onClick={() => (setMoved(true), setOpen(k), setId(g[0]!.id))}>
        <Icon item={g[0]!} className={g[0]!.kind === "read" ? undefined : "bg-warning/15 text-warning"} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-base leading-snug font-medium">{g[0]!.lead}</span>
          <span className="block truncate text-sm font-normal text-muted-foreground">{g.length > 1 ? many(g.length, "client") : g[0]!.below}</span>
        </span>
        <span className="shrink-0 self-start text-sm leading-6 font-normal text-muted-foreground">{stamp(g[0]!.at)}</span>
      </Button>
    ),
  );
}

const Icon = ({ item, className }: { item: Item; className?: string }) => {
  const I = ICONS[item.kind];
  return (
    <Round className={className}>
      <I />
    </Round>
  );
};

function One({ item, bring, leave, more, foot }: { item: Item; bring: boolean; leave: (back?: boolean) => void; more: React.ReactNode; foot?: React.ReactNode }) {
  const router = useRouter();
  const qc = useQueryClient();
  // one opened low in the list comes up from behind the bottom bar
  const box = useRef<HTMLDivElement>(null);
  // (void: newer browsers hand back a promise, which isn't a clean-up)
  useEffect(() => void (bring && box.current?.scrollIntoView({ block: "nearest" })), [bring]);
  const { task, kind } = item;
  // it leaves at once; what didn't get through comes back
  const send = useMutation({
    mutationFn: (go: () => Promise<unknown>) => (haptic("success"), go()),
    onMutate: () => leave(),
    onError: (e) => (leave(true), toast.error(e.message || "Couldn't send your answer. Try again.")),
    onSettled: () => Promise.all([tasksQueryKey, recordsQueryKey, approvalsQueryKey, conversationsQueryKey].map((queryKey) => qc.invalidateQueries({ queryKey }))),
  });
  const tell = (text: string) => send.mutate(() => api(`/tasks/${task!.id}/answer`, { text }));
  const set = (body: { status?: Task["status"]; dueAt?: string }) => api<Task>(`/tasks/${task!.id}`, body, "PATCH");
  const done = () => {
    send.mutate(() => set({ status: "done" }));
    toast(kind === "check" || kind === "read" ? "Done" : "Marked done", { description: task!.title, action: { label: "Undo", onClick: () => send.mutate(() => set({ status: task!.status })) } });
  };
  // its own chat; an older one gets one now
  const open = async () => {
    if (kind === "mine") return router.push(`/tasks?task=${task!.id}`);
    const chat = item.chat ?? (task && (await api<{ chatId: string | null }>(`/tasks/${task.id}/chat`, {})).chatId);
    if (chat) router.push(`/chat/${chat}`);
  };
  const approvals = useQuery({ queryKey: [...approvalsQueryKey, item.chat], queryFn: () => api<Approval[]>(`/conversations/${item.chat}/approvals`), enabled: kind === "ok" && !!item.chat });
  const ask = useQuery({ queryKey: ["task-ask", item.id, item.at], queryFn: () => api<{ card: NextStep | null; asks: AskCard[]; logins: SaveLoginCard[]; connects: App[] }>(`/tasks/${item.id}/ask`), enabled: kind === "answer" && !!task, staleTime: Infinity });
  const files = useQuery({ queryKey: ["made", "chat", item.chat], queryFn: () => api<MadeFile[]>(`/made?chat=${item.chat}`), enabled: kind !== "mine" && !!item.chat });

  const cards = (approvals.data ?? []).filter(stillWaiting);
  const shared = together(cards);
  const approval = cards[0];
  const asks = ask.data?.asks;
  const card = ask.data?.card;
  const login = ask.data?.logins[0];
  const app = ask.data?.connects[0];
  const failed = !!task?.waitingOn?.startsWith("a fix:");
  const waiting = (kind === "ok" && !!item.chat && approvals.isPending) || (kind === "answer" && !!task && ask.isPending);
  const title = (text: string) => (
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1">
        <Title>{text}</Title>
      </div>
      {more}
    </div>
  );
  return (
    <div ref={box} className="my-2 scroll-mt-20 scroll-mb-28 duration-200 animate-in fade-in slide-in-from-bottom-3 motion-reduce:animate-none">
      <section className="flex flex-col gap-3 rounded-3xl border bg-card p-4 text-base">
        {/* all of it opens the chat; the small picture at the end says so */}
        <button type="button" onClick={() => void open()} aria-label={`Open: ${item.below}, ${item.lead}`} className="group -m-1 flex cursor-pointer items-center gap-3 rounded-2xl p-1 text-left transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
          <Icon item={item} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-base leading-snug font-medium">{item.lead}</span>
            <span className="block truncate text-sm text-muted-foreground">{item.below}</span>
          </span>
          <span className="shrink-0 text-sm text-muted-foreground">{stamp(item.at)}</span>
          <span className="-my-1 grid size-11 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors group-hover:bg-secondary group-hover:text-foreground">
            <MessagesSquareIcon className="size-5" />
          </span>
        </button>
        {waiting ? (
          <>
            <Skeleton className="h-7 w-3/4" />
            <Skeleton className="h-11 w-40 rounded-2xl" />
          </>
        ) : kind === "ok" ? (
          shared.length ? (
            <AllowAll key={shared.length} typed approvals={shared} more={more} answer={(yes) => send.mutate(() => answerAll(shared, yes))} />
          ) : approval ? (
            <Allow key={approval.id} approval={approval} more={more} typed decide={(decision, input, said) => send.mutate(() => api(`/approvals/${approval.id}`, { decision, ...(input !== undefined && { input }), ...(said && { said }) }))} />
          ) : (
            <>
              {/* the card ran out, or went with a server restart: Emplio picks it up and asks on a new one */}
              {title(task ? `${task.waitingOn?.slice(OK.length) || "It"} is still waiting` : "Still waiting")}
              <Button className={cn(wide, "self-start")} onClick={() => (task ? tell("Carry on from where you stopped") : void open())}>
                {task ? "Carry on" : "Open the chat"}
              </Button>
            </>
          )
        ) : login ? (
          <>
            {title(signInTitle(login))}
            {/* told once nothing else is asked: the answer to a question carries on too */}
            <SignInBoxes key={login.name} card={login} done={() => (asks?.length || ask.data!.logins.length > 1 ? void ask.refetch() : tell(savedWords(login)))} />
          </>
        ) : app ? (
          <>
            {title(`Connect ${app.name}`)}
            <ChatSendContext.Provider value={tell}>
              <ConnectCard key={app.app} card={app} />
            </ChatSendContext.Provider>
            <Reply hint="Or type a reply" tell={tell} />
          </>
        ) : kind === "answer" && !asks?.length && !card && STOPPED.test(task?.waitingOn ?? "") ? (
          <>
            {title(failed ? "Something went wrong" : headline(task?.summary) || "What next?")}
            {!failed && <Lines of={task?.summary} open={() => void open()} />}
            <Files of={files.data} />
            <Row>
              <Button className={wide} onClick={() => tell(failed ? "Try again" : "Carry on")}>
                {failed ? "Try again" : "Carry on"}
              </Button>
              <Quiet onClick={done}>Mark done</Quiet>
            </Row>
            <Reply hint="Or type a reply" tell={tell} />
          </>
        ) : kind === "answer" ? (
          <>
            {!asks?.length && title(card?.question || task?.waitingOn?.replace(/^your answer: /, "") || "Your answer?")}
            {!asks?.length && card?.summary && <Small>{card.summary}</Small>}
            <Files of={files.data} />
            {asks?.length ? <Questions cards={asks} tell={tell} more={more} typed /> : !!card?.buttons.length && <Row><Options of={card.buttons} tell={tell} green /></Row>}
            {!asks?.length && <Reply hint={card?.buttons.length ? "Or type a reply" : "Your answer"} main={!card?.buttons.length} tell={tell} />}
          </>
        ) : kind === "check" || kind === "read" ? (
          <>
            {title(headline(task!.summary) || (kind === "check" ? "Please check" : "Done"))}
            <Lines of={task!.summary} open={() => void open()} />
            <Files of={files.data} />
            <Button className={cn(wide, "self-start")} onClick={done}>
              {kind === "check" ? "Looks good" : "Got it"}
            </Button>
            {kind === "check" && <Reply hint="Or say what to change" tell={tell} />}
          </>
        ) : (
          <>
            {title(daysAway(item.at) < 0 ? "Did you do this?" : "Due today")}
            {task!.notes && <p className="line-clamp-4 whitespace-pre-wrap text-muted-foreground">{task!.notes}</p>}
            <Row>
            <Button className={wide} onClick={done}>
              Done
            </Button>
            <Quiet onClick={() => send.mutate(() => set({ dueAt: new Date(Date.now() + 86_400_000).toLocaleDateString("en-CA") }))}>Tomorrow</Quiet>
            </Row>
          </>
        )}
        {foot}
      </section>
    </div>
  );
}

// What came of it, below its heading: a line for each thing, what it's about standing out ("7:00 · Team call")
const FEW = 6;
function Lines({ of, open }: { of?: string | null; open: () => void }) {
  const lines = of?.split("\n").slice(1) ?? [];
  if (!lines.length) return of?.endsWith("…") ? <SeeAll open={open} /> : null;
  return (
    <>
      <ul className="flex flex-col divide-y divide-border">
        {lines.slice(0, FEW).map((line, i) => {
          const at = line.indexOf(" · ");
          return (
            <li key={i} className="py-2 leading-snug break-words text-muted-foreground first:pt-0 last:pb-0">
              {at > 0 ? (
                <>
                  <span className="font-medium text-foreground">{line.slice(0, at)}</span>
                  {line.slice(at)}
                </>
              ) : (
                line
              )}
            </li>
          );
        })}
      </ul>
      {(lines.length > FEW || of!.endsWith("…")) && <SeeAll open={open} />}
    </>
  );
}
const SeeAll = ({ open }: { open: () => void }) => (
  <Button variant="ghost" type="button" className="-my-1.5 -ml-3 h-11 gap-1 self-start px-3 text-sm font-medium text-muted-foreground" onClick={open}>
    See all
    <ChevronRightIcon className="size-4" />
  </Button>
);

// What they're asked about: a small line each, and a tap opens it beside the page
function Files({ of = [] }: { of?: MadeFile[] }) {
  const open = useOpenFile();
  if (!of.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {of.slice(0, 3).map((f) => (
        <Button key={f.id} variant="outline" className="h-12 max-w-full shrink justify-start gap-2.5 rounded-2xl px-2.5 text-sm font-medium" onClick={() => open?.({ id: f.id, url: f.url, name: f.name, mediaType: f.mediaType })}>
          {fileKind(f) === "image" ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={imageHref(f.url, 320)} alt="" className="size-8 shrink-0 rounded-lg border bg-white object-contain" />
          ) : (
            <FileTypeIcon file={f} className="size-5 shrink-0 text-muted-foreground" />
          )}
          <span className="truncate">{f.name}</span>
        </Button>
      ))}
    </div>
  );
}
