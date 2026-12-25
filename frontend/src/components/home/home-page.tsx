"use client";

import type { Automation, SavedJob, Task } from "@emplio/shared";
import { CreditMeter } from "@cloud/client";
import { useMutation } from "@tanstack/react-query";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { AutomationsDialog } from "@/components/chat/automations-dialog";
import { PageAsk } from "@/components/chat/composer";
import { WelcomeDialog } from "@/components/chat/first-run";
import { StartJobDialog, useCurrentClients, useTaken } from "@/components/home/job-dialogs";
import { Need } from "@/components/home/need";
import { Heading, many, Nothing, row, TextButton } from "@/components/home/rows";
import { everyWords } from "@/lib/every-words";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Progress } from "@/components/ui/progress";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api, tasksQueryKey, useAutomations, useConversations, useMe, useSavedJobs, useTasks, useWorking, type Working } from "@/lib/api";
import { useNeeds } from "@/lib/needs";
import { cn } from "@/lib/utils";
import { FilePanel, OpenFileProvider } from "@/components/files/file-viewer";
import { stateOf, useStop } from "@/lib/recent";
import { dayText, daysAway } from "@/lib/when";

const TABS = [
  ["start", "Start"],
  ["doing", "Doing"],
  ["need", "Needs you"],
  ["done", "Done"],
] as const;

// Home: say what you need, or start a job. What's running, what waits on them and what's finished are a tab away.
export function HomePage() {
  const router = useRouter();
  const needs = useNeeds();
  const stops = useStop();
  const doing = useDoing(stops);
  const asked = useSearchParams().get("tab");
  // opens on what needs them, else on what they can start, and stays there once the last of it is done
  const [first, setFirst] = useState<string>();
  if (!first && needs.ready) setFirst(needs.count ? "need" : "start");
  const tab = TABS.some(([t]) => t === asked) ? asked! : (first ?? "start");
  const count: Record<string, number> = { doing: doing.length, need: needs.count };
  const [file, setFile] = useState<Parameters<typeof FilePanel>[0]["file"]>(null);
  return (
    <OpenFileProvider value={setFile}>
    <div className="flex min-h-0 flex-1">
    <div className="under-tabs min-h-0 min-w-0 flex-1 overflow-y-auto">
      <div className="mx-auto grid w-full max-w-3xl grid-cols-[minmax(0,1fr)] gap-4 px-4 pt-6 pb-4 md:pt-14">
        <SidebarTrigger className="absolute top-3 left-3" />
        {/* beside the menu on a computer */}
        <div className="empty:hidden md:hidden">
          <CreditMeter />
        </div>
        <h1 className="text-2xl font-semibold md:text-3xl">What do you need?</h1>
        <div data-tip="home-box" data-tip-side="bottom">
          <PageAsk inline />
        </div>
        <Tabs value={tab} onValueChange={(t: string) => router.replace(`/home?tab=${t}`, { scroll: false })} className="gap-1">
          <TabsList variant="line" data-tip="home-tabs" data-tip-side="bottom" className="h-12! w-full justify-between border-b p-0">
            {TABS.map(([t, label]) => (
              <TabsTrigger key={t} value={t} className="h-12 px-1 text-base font-semibold after:bottom-[-1px]! after:bg-primary!">
                {label}
                {count[t] ? <span className={t === "need" ? "min-w-5 rounded-full bg-warning px-1.5 text-center text-xs leading-5 text-background" : "text-muted-foreground"}>{count[t]}</span> : null}
              </TabsTrigger>
            ))}
          </TabsList>
          <TabsContent value="start">
            <Start />
          </TabsContent>
          <TabsContent value="doing">
            <Doing items={doing} />
          </TabsContent>
          <TabsContent value="need">
            {needs.ready ? <Need needs={needs} doing={doing.length} /> : <Loading />}
          </TabsContent>
          <TabsContent value="done">
            <Done />
          </TabsContent>
        </Tabs>
      </div>
      {stops.dialog}
      <WelcomeDialog settled={false} />
    </div>
    <FilePanel file={file} onClose={() => setFile(null)} />
    </div>
    </OpenFileProvider>
  );
}

function Line({ title, about, onOpen, children }: { title: string; about?: React.ReactNode; onOpen: () => void; children?: React.ReactNode }) {
  return (
    <div className={row}>
      <button type="button" onClick={onOpen} className="min-w-0 flex-1 cursor-pointer text-left">
        <span className="block text-lg leading-snug font-semibold break-words">{title}</span>
        {about && <span className="block truncate text-muted-foreground">{about}</span>}
      </button>
      {children ?? <ChevronRightIcon className="size-5 shrink-0 text-muted-foreground" aria-hidden />}
    </div>
  );
}

const repeats = (a: Automation) =>
  a.when === "schedule" ? everyWords(a.schedule ?? "") : a.when === "new client" ? "For each new client" : a.when === "trigger" ? "By itself, when something comes in" : "";

// this few are seen at a glance: no groups to open
const FEW = 8;

function Start() {
  const router = useRouter();
  const jobs = useSavedJobs();
  const automations = useAutomations().data ?? [];
  const owner = useMe().data?.workspaces[0]?.role !== "member";
  const [auto, setAuto] = useState(false);
  const run = useMutation({
    mutationFn: (a: Automation) => api(`/automations/${encodeURIComponent(a.name)}/run`, {}),
    onSuccess: () => router.push("/home?tab=doing"),
    onError: (e) => toast.error(e.message),
  });
  if (!jobs.data) return <Loading />;
  const of = (j: SavedJob) => automations.find((a) => a.job === j.key && a.enabled);
  const row = (j: SavedJob) => <JobRow key={j.key} job={j} repeats={of(j) && repeats(of(j)!)} />;
  const own = jobs.data.filter((j) => !j.readyMade);
  const ready = jobs.data.filter((j) => j.readyMade);
  // work set to repeat from a chat, before there were jobs: it starts and shows here all the same
  const others = automations.filter((a) => !a.job && a.enabled && !a.error);
  const groups = [...new Set(ready.map((j) => j.group))];
  return (
    <>
      {own.map(row)}
      {others.map((a) => (
        <Line key={a.name} title={(a.prompt.split("\n")[0] ?? a.name).replace(/^#+\s*/, "")} about={`↻ ${repeats(a)}`} onOpen={() => (owner ? setAuto(true) : undefined)}>
          {owner && (
            <Button className="h-11 px-5 text-base font-semibold" disabled={run.isPending && run.variables?.name === a.name} onClick={() => run.mutate(a)}>
              Start
            </Button>
          )}
        </Line>
      ))}
      {ready.length > 0 && <Heading>Ready-made</Heading>}
      {ready.length <= FEW
        ? ready.map(row)
        : groups.map((g) => {
            const inside = ready.filter((j) => j.group === g);
            return (
              // the first one open, so there's something to start in sight
              <Collapsible key={g} defaultOpen={g === groups[0]} className="border-b last:border-b-0">
                <CollapsibleTrigger className="group flex min-h-18 w-full cursor-pointer items-center gap-3 py-3 text-left">
                  <span className="min-w-0 flex-1">
                    <span className="block text-lg leading-snug font-semibold">{g}</span>
                    <span className="block truncate text-muted-foreground">{inside.map((j) => j.name).join(", ")}</span>
                  </span>
                  <span className="text-muted-foreground">{inside.length}</span>
                  <ChevronDownIcon className="size-5 shrink-0 text-muted-foreground transition-transform group-data-panel-open:rotate-180" />
                </CollapsibleTrigger>
                <CollapsibleContent className="mb-3 border-l-2 pl-4">{inside.map(row)}</CollapsibleContent>
              </Collapsible>
            );
          })}
      {!jobs.data.length && !others.length && <Nothing title="No jobs yet">Say what you need above. Done once, it can be saved here to start again.</Nothing>}
      <AutomationsDialog open={auto} onOpenChange={setAuto} />
    </>
  );
}

// A job to start, right where it's listed: what it asks for is a dialog over the page, and once it runs they're taken to it
export function JobRow({ job, repeats, client }: { job: SavedJob; repeats?: string; client?: string }) {
  const [open, setOpen] = useState(false);
  const mine = new Set(useNeeds().tasks.map((t) => t.id));
  const taken = useTaken(job);
  const clients = useCurrentClients() ?? [];
  // what's on now, to go to: the row itself is for starting another
  const on = (useTasks().data ?? []).filter((t) => t.job === job.key && !t.assigneeId && ["todo", "doing", "waiting", "review"].includes(t.status) && !(t.status === "todo" && t.dueAt && daysAway(t.dueAt) > 0) && (!client || t.client === client));
  const need = on.filter((t) => mine.has(t.id)).length;
  const all = on.length > 0 && need === on.length;
  const whom = client ? [client] : clients.map((c) => c.slug);
  // nobody left to start it for; one that isn't for a client can always be started
  const left = !job.forClient || !whom.length || whom.some((c) => !taken.has(c));
  const days = job.dueOn ? daysAway(job.dueOn) : -1;
  const soon = left && days >= 0 && days <= 3;
  const about = [left && days >= 0 && days <= 14 && `Due ${dayText(job.dueOn!)}`, left || client ? job.hint : "Running or done for everyone", repeats && `↻ ${repeats}`].filter(Boolean).join(". ");
  return (
    <div className={cn(row, "py-4 last:border-b-0")}>
      <div className="min-w-0 flex-1">
        <button type="button" onClick={() => setOpen(true)} className="block w-full cursor-pointer text-left">
          <span className="block text-lg leading-snug font-semibold break-words">{job.name}</span>
          {about && <span className={cn("block", soon ? "font-medium text-warning" : "text-muted-foreground")}>{about}</span>}
        </button>
        {on.length > 0 && (
          <Link
            href={on.length === 1 && on[0]!.workConversationId ? `/chat/${on[0]!.workConversationId}` : `/home?tab=${all ? "need" : "doing"}`}
            className={cn("relative mt-1 inline-flex items-center gap-1 font-medium after:absolute after:-inset-x-2 after:-inset-y-2.5", all ? "text-warning" : "text-primary")}
          >
            {all ? `${need} ${need === 1 ? "needs" : "need"} you` : `${on.length} running`}
            <ChevronRightIcon className="size-4" />
          </Link>
        )}
      </div>
      {left ? (
        <Button onClick={() => setOpen(true)} className="h-11 px-5 text-base font-semibold" aria-label={`Start: ${job.name}`}>
          Start
        </Button>
      ) : (
        whom.some((c) => taken.get(c) !== "Already running") && (
          <Button variant="secondary" onClick={() => setOpen(true)} className="h-11 px-4 text-base font-semibold" aria-label={`Do it again: ${job.name}`}>
            Do it again
          </Button>
        )
      )}
      <StartJobDialog job={job} client={client} open={open} onOpenChange={setOpen} />
    </div>
  );
}

const Loading = () => (
  <div className="grid gap-3 pt-3">
    {[0, 1, 2, 3].map((i) => (
      <Skeleton key={i} className="h-12" />
    ))}
  </div>
);

// a task's own chat; an older one gets one as it's opened
export function useOpenTask() {
  const router = useRouter();
  return async (t: Task) => {
    const chat = t.workConversationId ?? (await api<{ chatId: string | null }>(`/tasks/${t.id}/chat`, {})).chatId;
    if (chat) router.push(`/chat/${chat}`);
  };
}

type Item = { id: string; title: string; about: string; at: string; open: () => void; step?: string | null; progress?: number | null; stop: () => void };
const ago = (iso: string) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  return m < 1 ? "just now" : m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`;
};

// everything Emplio is on now: jobs and tasks started, chats it's replying in, and its agents
function useDoing({ stopTask, stopChat, stopWork }: ReturnType<typeof useStop>): Item[] {
  const router = useRouter();
  const openTask = useOpenTask();
  // one nothing has touched for days isn't running: it's on the Tasks page. A job is only ever here, one put off till later too
  const tasks = (useTasks().data ?? []).filter((t) => !t.assigneeId && ((t.status === "doing" && (t.running || !!t.job || daysAway(t.updatedAt) >= -1)) || (t.status === "todo" && t.job)));
  const working = (useWorking().data ?? []).filter((w) => w.status === "working");
  const inTasks = new Set(tasks.map((t) => t.workConversationId));
  const chats = (useConversations().data ?? []).filter((c) => c.running && !inTasks.has(c.id));
  return [
    ...tasks.map((t) => ({ id: t.id, title: t.title, about: t.clientName ?? "", step: t.status === "todo" ? stateOf(t).label : (t.step ?? "Working on it"), progress: t.progress, at: t.updatedAt, open: () => void openTask(t), stop: () => stopTask(t) })),
    ...chats.map((c) => ({ id: c.id, title: c.title, about: "In a chat", at: c.updatedAt, open: () => router.push(`/chat/${c.id}`), stop: () => stopChat(c) })),
    ...working
      .filter((w) => !inTasks.has(w.chatId))
      .map((w) => ({ id: w.id, title: w.name, about: w.by ? `Started by ${w.by}` : "", at: w.startedAt, open: () => w.chatId && router.push(`/chat/${w.chatId}`), stop: () => stopWork(w) })),
  ].sort((a, b) => b.at.localeCompare(a.at));
}

function Doing({ items }: { items: Item[] }) {
  if (!items.length) return <Nothing title="Nothing is running">Pick something from Start.</Nothing>;
  return (
    <>
      {items.map((i) => (
        <div key={i.id} className={row}>
          <button type="button" onClick={i.open} className="min-w-0 flex-1 cursor-pointer text-left">
            <span className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 text-lg leading-snug font-semibold break-words">{i.title}</span>
              <span className="shrink-0 text-sm text-muted-foreground">{ago(i.at)}</span>
            </span>
            {i.about && <span className="block text-muted-foreground">{i.about}</span>}
            {i.step && <span className="line-clamp-2 text-muted-foreground">{i.step}</span>}
            {i.progress != null && <Progress value={i.progress} className="mt-2" aria-label="Progress" />}
          </button>
          <Button variant="secondary" className="h-11 px-4 text-base font-semibold" aria-label={`Stop: ${i.title}`} onClick={i.stop}>
            Stop
          </Button>
        </div>
      ))}
    </>
  );
}

function Done() {
  const openTask = useOpenTask();
  const { again } = useStop();
  const { data } = useTasks();
  const [shown, setShown] = useState(20);
  if (!data) return <Loading />;
  const at = (t: Task) => t.doneAt ?? t.updatedAt;
  // stopped ones too, to start again
  const all = data.filter((t) => !t.assigneeId && (t.status === "done" || (t.status === "cancelled" && !!t.workConversationId))).sort((a, b) => at(b).localeCompare(at(a)));
  if (!all.length) return <Nothing title="Nothing finished yet">Finished jobs stay here.</Nothing>;
  const days = Map.groupBy(all.slice(0, shown), (t) => dayText(at(t)));
  return (
    <>
      {[...days].map(([day, tasks]) => (
        <section key={day}>
          <Heading>{day}</Heading>
          {tasks.map((t) => (
            <Line key={t.id} title={t.title} about={[t.status === "cancelled" && "Stopped", t.clientName, new Date(at(t)).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })].filter(Boolean).join(" · ")} onOpen={() => void openTask(t)}>
              {t.status === "cancelled" && (
                <Button variant="secondary" className="h-11 px-4 text-base font-semibold" aria-label={`Start again: ${t.title}`} disabled={again.isPending && again.variables?.id === t.id} onClick={() => again.mutate(t, { onSuccess: () => void openTask(t) })}>
                  Start again
                </Button>
              )}
            </Line>
          ))}
        </section>
      ))}
      {all.length > shown && (
        <TextButton onClick={() => setShown(shown + 30)}>Show older</TextButton>
      )}
    </>
  );
}
