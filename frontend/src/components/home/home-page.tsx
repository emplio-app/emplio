"use client";

import type { Automation, SavedJob, Task } from "@emplio/shared";
import { CreditMeter } from "@cloud/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { AutomationsDialog } from "@/components/chat/automations-dialog";
import { PageAsk } from "@/components/chat/composer";
import { WelcomeDialog } from "@/components/chat/first-run";
import { useConfirm } from "@/components/confirm";
import { StartJobDialog } from "@/components/home/job-dialogs";
import { NeedsYou } from "@/components/tasks/needs-you";
import { everyWords } from "@/lib/every-words";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api, tasksQueryKey, useAutomations, useConversations, useMe, useSavedJobs, useTasks, useWorking, type Working } from "@/lib/api";
import { useNeeds } from "@/lib/needs";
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
  const doing = useDoing();
  const asked = useSearchParams().get("tab");
  // opens on what needs them, else on what they can start, and stays there once the last of it is done
  const [first, setFirst] = useState<string>();
  if (!first && needs.ready) setFirst(needs.count ? "need" : "start");
  const tab = TABS.some(([t]) => t === asked) ? asked! : (first ?? "start");
  const count: Record<string, number> = { doing: doing.length, need: needs.count };
  return (
    <div className="under-tabs min-h-0 flex-1 overflow-y-auto">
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
              <TabsTrigger key={t} value={t} className="h-12 px-1 text-[0.95rem] after:bottom-[-1px]! after:bg-primary!">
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
            <Needs />
          </TabsContent>
          <TabsContent value="done">
            <Done />
          </TabsContent>
        </Tabs>
      </div>
      <WelcomeDialog settled={false} />
    </div>
  );
}

const Nothing = ({ title, children }: { title: string; children?: React.ReactNode }) => (
  <div className="grid gap-1 py-14 text-center">
    <p className="font-medium">{title}</p>
    {children && <p className="text-sm text-muted-foreground">{children}</p>}
  </div>
);
const Heading = ({ children }: { children: React.ReactNode }) => <h2 className="pt-5 pb-1 font-sans text-sm font-medium tracking-normal text-muted-foreground">{children}</h2>;

function Line({ title, about, onOpen, children }: { title: string; about?: React.ReactNode; onOpen: () => void; children?: React.ReactNode }) {
  return (
    <div className="flex min-h-16 items-center gap-3 border-b py-2.5 last:border-b-0">
      <button type="button" onClick={onOpen} className="min-w-0 flex-1 cursor-pointer text-left">
        <span className="block truncate font-medium">{title}</span>
        {about && <span className="block truncate text-sm text-muted-foreground">{about}</span>}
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
    onSuccess: () => toast("It's running", { action: { label: "Open", onClick: () => router.push("/home?tab=doing") } }),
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
            <Button variant="outline" className="h-10 px-4" disabled={run.isPending && run.variables?.name === a.name} onClick={() => run.mutate(a)}>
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
                <CollapsibleTrigger className="group flex min-h-16 w-full cursor-pointer items-center gap-3 py-2.5 text-left">
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{g}</span>
                    <span className="block truncate text-sm text-muted-foreground">{inside.map((j) => j.name).join(", ")}</span>
                  </span>
                  <span className="text-sm text-muted-foreground">{inside.length}</span>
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

export function JobRow({ job, repeats, client }: { job: SavedJob; repeats?: string; client?: string }) {
  const [open, setOpen] = useState(false);
  const due = job.dueOn && daysAway(job.dueOn) >= 0 && daysAway(job.dueOn) <= 14 ? `Due ${dayText(job.dueOn)}` : "";
  const about = [due, job.hint, repeats && `↻ ${repeats}`].filter(Boolean).join(" · ");
  return (
    <div className="flex min-h-16 items-center gap-3 border-b py-2.5 last:border-b-0">
      <Link href={`/jobs/${encodeURIComponent(job.key)}`} className="min-w-0 flex-1">
        <span className="block truncate font-medium">{job.name}</span>
        {about && <span className="block truncate text-sm text-muted-foreground">{about}</span>}
      </Link>
      <Button variant="outline" className="h-10 px-4" aria-label={`Start: ${job.name}`} onClick={() => setOpen(true)}>
        Start
      </Button>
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

type Item = { id: string; title: string; about: string; at: string; open: () => void; stop?: Working };
const ago = (iso: string) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  return m < 1 ? "just now" : m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`;
};

// everything Emplio is on now: jobs and tasks started, chats it's replying in, and its agents
function useDoing(): Item[] {
  const router = useRouter();
  const openTask = useOpenTask();
  // one nothing has touched for days isn't running: it's on the Tasks page
  const tasks = (useTasks().data ?? []).filter((t) => !t.assigneeId && ((t.status === "doing" && (t.running || daysAway(t.updatedAt) >= -1)) || (t.status === "todo" && t.job && !t.dueAt)));
  const working = (useWorking().data ?? []).filter((w) => w.status === "working");
  const inTasks = new Set(tasks.map((t) => t.workConversationId));
  const chats = (useConversations().data ?? []).filter((c) => c.running && !inTasks.has(c.id));
  return [
    ...tasks.map((t) => ({ id: t.id, title: t.title, about: [t.clientName, t.status === "todo" ? "Starting" : ago(t.updatedAt)].filter(Boolean).join(" · "), at: t.updatedAt, open: () => void openTask(t) })),
    ...chats.map((c) => ({ id: c.id, title: c.title, about: "In a chat", at: c.updatedAt, open: () => router.push(`/chat/${c.id}`) })),
    ...working
      .filter((w) => !inTasks.has(w.chatId))
      .map((w) => ({ id: w.id, title: w.name, about: [ago(w.startedAt), w.by && `started by ${w.by}`].filter(Boolean).join(" · "), at: w.startedAt, open: () => w.chatId && router.push(`/chat/${w.chatId}`), stop: w })),
  ].sort((a, b) => b.at.localeCompare(a.at));
}

function Doing({ items }: { items: Item[] }) {
  const queryClient = useQueryClient();
  const [dialog, confirm] = useConfirm();
  const stop = useMutation({
    mutationFn: (w: Working) => api(`/jobs/${w.id}/stop`, {}),
    onSuccess: (_, w) => toast.success(`Stopped: ${w.name}`),
    onError: (e) => toast.error(e.message),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["working"] }),
  });
  if (!items.length) return <Nothing title="Nothing is running">Pick something from Start.</Nothing>;
  return (
    <>
      {dialog}
      {items.map((i) => (
        <Line key={i.id} title={i.title} about={i.about} onOpen={i.open}>
          {i.stop && (
            <Button
              variant="outline"
              className="h-10 px-4"
              onClick={() => confirm({ title: `Stop "${i.title}"?`, description: "Emplio stops this now, along with anything it started. Work already finished stays.", action: "Stop", onConfirm: () => stop.mutate(i.stop!) })}
            >
              Stop
            </Button>
          )}
        </Line>
      ))}
    </>
  );
}

function Needs() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { tasks, chats, agents, count, ready } = useNeeds();
  const change = useMutation({
    mutationFn: ({ id, ...body }: { id: string; status?: Task["status"]; dueAt?: string }) => api<Task>(`/tasks/${id}`, body, "PATCH"),
    onError: (e) => toast.error(e.message),
    onSettled: () => queryClient.invalidateQueries({ queryKey: tasksQueryKey }),
  });
  const done = (t: Task) => {
    change.mutate({ id: t.id, status: "done" });
    toast("Marked done", { description: t.title, action: { label: "Undo", onClick: () => change.mutate({ id: t.id, status: t.status }) } });
  };
  const tomorrow = () => new Date(Date.now() + 86_400_000).toLocaleDateString("en-CA");
  if (!ready) return <Loading />;
  if (!count) return <Nothing title="All clear">Nothing needs you right now.</Nothing>;
  return (
    <div className="grid gap-4 pt-4">
      {tasks.length > 0 && <NeedsYou bare items={tasks} onDone={done} onTomorrow={(t) => change.mutate({ id: t.id, dueAt: tomorrow() })} onDetails={(t) => router.push(`/tasks?task=${t.id}`)} />}
      {chats.length + agents.length > 0 && (
        <div>
          {chats.map((c) => (
            <Line key={c.id} title={c.title} about="Needs your OK" onOpen={() => router.push(`/chat/${c.id}`)} />
          ))}
          {agents.map((w) => (
            <Line key={w.id} title={w.name} about="Needs your answer" onOpen={() => router.push(`/chat/${w.chatId}`)} />
          ))}
        </div>
      )}
    </div>
  );
}

function Done() {
  const openTask = useOpenTask();
  const { data } = useTasks();
  const [shown, setShown] = useState(20);
  if (!data) return <Loading />;
  const at = (t: Task) => t.doneAt ?? t.updatedAt;
  const all = data.filter((t) => !t.assigneeId && t.status === "done").sort((a, b) => at(b).localeCompare(at(a)));
  if (!all.length) return <Nothing title="Nothing finished yet">Finished jobs stay here.</Nothing>;
  const days = Map.groupBy(all.slice(0, shown), (t) => dayText(at(t)));
  return (
    <>
      {[...days].map(([day, tasks]) => (
        <section key={day}>
          <Heading>{day}</Heading>
          {tasks.map((t) => (
            <Line key={t.id} title={t.title} about={[t.clientName, new Date(at(t)).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })].filter(Boolean).join(" · ")} onOpen={() => void openTask(t)} />
          ))}
        </section>
      ))}
      {all.length > shown && (
        <Button variant="ghost" className="mt-2 text-muted-foreground" onClick={() => setShown(shown + 30)}>
          Show older
        </Button>
      )}
    </>
  );
}
