"use client";

import type { Approval, AskCard, ConnectCard as App, MadeFile, NextStep, SaveLoginCard, Task } from "@emplio/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, ChevronRightIcon, ListTodoIcon, type LucideIcon, MessageCircleQuestionMarkIcon, MessagesSquareIcon, SearchCheckIcon, SendIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useOpenFile } from "@/components/files/file-viewer";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Allow, Options, Questions, Quiet, Reply, Round, Row, Small, Title, wide } from "@/components/chat/answer-bar";
import { stillWaiting } from "@/components/chat/approval-card";
import { imageHref } from "@/components/chat/attachments";
import { ChatSendContext, ConnectCard } from "@/components/chat/connect-card";
import { FileTypeIcon, kindOf as fileKind } from "@/components/files/file-viewer";
import { many } from "@/components/home/rows";
import { savedWords, SignInBoxes, signInTitle } from "@/components/logins/save-login";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api, approvalsQueryKey, conversationsQueryKey, recordsQueryKey, tasksQueryKey, type Working } from "@/lib/api";
import { haptic } from "@/lib/haptics";
import type { useNeeds } from "@/lib/needs";
import { cn } from "@/lib/utils";
import { dayText, daysAway } from "@/lib/when";

const OK = "your OK: ";
// it stopped without finishing or asking (backend tasks.ts): what it said last, and carry on or call it done
const STOPPED = /^a (look from|fix:)/;
type Kind = "ok" | "answer" | "check" | "mine";
const ICONS: Record<Kind, LucideIcon> = { ok: SendIcon, answer: MessageCircleQuestionMarkIcon, check: SearchCheckIcon, mine: ListTodoIcon };
// lead: what it is, as it's called everywhere. below: whose it is, else what it needs
type Item = { id: string; group: string; kind: Kind; lead: string; client: string | null; below: string; at: string; chat: string | null; task?: Task; agent?: Working };

const kindOf = (t: Task): Kind => (t.assigneeId ? "mine" : t.status === "review" ? "check" : t.waitingOn?.startsWith(OK) ? "ok" : "answer");
const SAID: Record<Kind, string> = { ok: "Needs your OK", answer: "Has a question", check: "Ready to check", mine: "Yours to do" };
const itemsOf = ({ tasks, chats, agents }: ReturnType<typeof useNeeds>): Item[] => [
  ...tasks.map((t) => {
    const kind = kindOf(t);
    return { id: t.id, group: `${t.job ?? t.id} ${kind}`, kind, lead: t.title, client: t.clientName, below: t.clientName ?? SAID[kind], at: t.assigneeId ? (t.dueAt ?? t.updatedAt) : t.updatedAt, chat: t.workConversationId, task: t };
  }),
  ...chats.map((c) => ({ id: c.id, group: c.id, kind: "ok" as const, lead: c.title, client: null, below: SAID.ok, at: c.updatedAt, chat: c.id })),
  ...agents.map((w) => ({ id: w.id, group: w.id, kind: "answer" as const, lead: w.name, client: null, below: SAID.answer, at: w.startedAt, chat: w.chatId, agent: w })),
];
const stamp = (iso: string) => (daysAway(iso) === 0 && iso.length > 10 ? new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : dayText(iso));

// a line on Home's card
export const cardLine = "flex min-h-16 items-center gap-3 px-4 py-3 text-left outline-none transition-colors hover:bg-secondary/50 focus-visible:bg-secondary/50";

// On Home, all that waits on them is one line; a tap goes to the cards
export function NeedLine({ needs }: { needs: ReturnType<typeof useNeeds> }) {
  const items = itemsOf(needs);
  const first = items[0];
  if (!first) return null;
  const one = items.length === 1;
  return (
    <Link href="/home?tab=need" className={cardLine}>
      <Icon item={first} className="bg-warning/15 text-warning" />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{one ? first.lead : `${items.length} things need you`}</span>
        <span className="block truncate text-sm text-muted-foreground">{one ? SAID[first.kind] : [...new Set(items.map((i) => i.lead))].join(", ")}</span>
      </span>
      <ChevronRightIcon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
    </Link>
  );
}

// Needs you: one card open, the rest a short line each. Done with one, the next opens by itself; another one is a tap
// away. The same need for many clients is one line, gone through one by one
export function Need({ needs, doing }: { needs: ReturnType<typeof useNeeds>; doing: number }) {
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
  if (!key || !group) return <AllDone doing={doing} />;
  const at = Math.max(0, group.findIndex((i) => i.id === id));
  const item = group[at]!;
  if (key !== open) setOpen(key);
  if (item.id !== id) setId(item.id);
  return groups.map(([k, g]) =>
    k === key ? (
      <One
        key={`${item.id} ${item.at}`}
        item={item}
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
        <Icon item={g[0]!} className="bg-secondary text-muted-foreground" />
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

function One({ item, bring, leave, more }: { item: Item; bring: boolean; leave: (back?: boolean) => void; more: React.ReactNode }) {
  const router = useRouter();
  const qc = useQueryClient();
  // one opened low in the list comes up from behind the bottom bar
  const box = useRef<HTMLDivElement>(null);
  // (void: newer browsers hand back a promise, which isn't a clean-up)
  useEffect(() => void (bring && box.current?.scrollIntoView({ block: "nearest" })), [bring]);
  const { task, agent, kind } = item;
  // it leaves at once; what didn't get through comes back
  const send = useMutation({
    mutationFn: (go: () => Promise<unknown>) => (haptic("success"), go()),
    onMutate: () => leave(),
    onError: (e) => (leave(true), toast.error(e.message || "Couldn't send your answer. Try again.")),
    onSettled: () => Promise.all([tasksQueryKey, recordsQueryKey, approvalsQueryKey, conversationsQueryKey, ["working"]].map((queryKey) => qc.invalidateQueries({ queryKey }))),
  });
  const tell = (text: string) => send.mutate(() => (agent ? api(`/jobs/${agent.id}/answer`, { text }) : api(`/tasks/${task!.id}/answer`, { text })));
  const set = (body: { status?: Task["status"]; dueAt?: string }) => api<Task>(`/tasks/${task!.id}`, body, "PATCH");
  const done = () => {
    send.mutate(() => set({ status: "done" }));
    toast(kind === "check" ? "Done" : "Marked done", { description: task!.title, action: { label: "Undo", onClick: () => send.mutate(() => set({ status: task!.status })) } });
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

  const approval = approvals.data?.find(stillWaiting);
  const asks = agent ? agent.asks : ask.data?.asks;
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
          approval ? (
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
            {title(failed ? "Something went wrong" : task?.summary || "What next?")}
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
            {!asks?.length && title(card?.question || task?.waitingOn || "Your answer?")}
            {!asks?.length && card?.summary && <Small>{card.summary}</Small>}
            <Files of={files.data} />
            {asks?.length ? <Questions cards={asks} tell={tell} more={more} typed /> : !!card?.buttons.length && <Row><Options of={card.buttons} tell={tell} green /></Row>}
            {!asks?.length && <Reply hint={card?.buttons.length ? "Or type a reply" : "Your answer"} main={!card?.buttons.length} tell={tell} />}
          </>
        ) : kind === "check" ? (
          <>
            {title("Please check")}
            {task!.summary && <p className="line-clamp-4 whitespace-pre-wrap text-muted-foreground">{task!.summary}</p>}
            <Files of={files.data} />
            <Button className={cn(wide, "self-start")} onClick={done}>
              Looks good
            </Button>
            <Reply hint="Or say what to change" tell={tell} />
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
      </section>
    </div>
  );
}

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

const AllDone = ({ doing }: { doing: number }) => (
  <div className="flex flex-col items-center gap-1 py-16 text-center">
    <span className="mb-3 grid size-20 place-items-center rounded-full bg-primary/12 text-primary">
      <CheckIcon className="size-9" />
    </span>
    <p className="font-heading text-3xl font-bold">All done</p>
    <p className="text-lg text-muted-foreground">{doing ? `Emplio is working on ${many(doing, "job")}.` : "Nothing needs you."}</p>
  </div>
);
