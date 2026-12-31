"use client";

import type { Automation, SavedJob, Task } from "@emplio/shared";
import { CreditMeter, SAMPLE_JOB, useCreditStatus } from "@cloud/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRightIcon, CheckIcon, ChevronDownIcon, ChevronRightIcon, HistoryIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { SAY_FILES, SAY_TEXT, uploadSamples } from "@/components/chat/attachments";
import { AutomationsDialog } from "@/components/chat/automations-dialog";
import { PageAsk } from "@/components/chat/composer";
import { useDraft } from "@/components/chat/draft";
import { WelcomeDialog } from "@/components/chat/first-run";
import { StartJobDialog, useTaken } from "@/components/home/job-dialogs";
import { Need, needLines } from "@/components/home/need";
import { Heading, many, row, Search } from "@/components/home/rows";
import { everyWords } from "@/lib/every-words";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { useIsMobile } from "@/hooks/use-mobile";
import { api, tasksQueryKey, useAutomations, useConversations, useMe, useSavedJobs, useTasks } from "@/lib/api";
import { closeness } from "@/lib/closest";
import { useNeeds } from "@/lib/needs";
import { cn } from "@/lib/utils";
import { FilePanel, OpenFileProvider } from "@/components/files/file-viewer";
import { batchHref, batchOf, doneOf, headline, stateOf } from "@/lib/recent";
import { dayText, daysAway } from "@/lib/when";

// On a computer the page sits in the middle, by its height as it opens. Then it stays put: opening a group, searching or
// new work coming in never moves the box they're typing in. Only a window of another height places it again.
let lastTop = "9vh";
function useMiddle(ready: boolean) {
  const page = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(lastTop);
  useLayoutEffect(() => {
    const el = page.current;
    const around = el?.parentElement;
    if (!ready || !el || !around) return;
    let height = 0;
    const place = () => {
      if (around.clientHeight === height) return;
      height = around.clientHeight;
      const { paddingTop, paddingBottom } = getComputedStyle(el);
      const inside = el.offsetHeight - parseFloat(paddingTop) - parseFloat(paddingBottom);
      // never under the button that hides the menu
      lastTop = `${Math.max(56, Math.round((height - inside) / 2))}px`;
      setTop(lastTop);
    };
    place();
    const watch = new ResizeObserver(place);
    watch.observe(around);
    return () => watch.disconnect();
  }, [ready]);
  return { ref: page, style: { "--top": top } as React.CSSProperties };
}

// Home, all on one page: say what you need, in one box; then one list of what's going on (what waits on them, what's
// running, what just finished), a line for each piece of work; then every job there is to start
export function HomePage() {
  const needs = useNeeds();
  const jobs = useSavedJobs().data;
  const tasks = useTasks().data;
  const credit = useCreditStatus().data;
  const ready = !!jobs && !!tasks && needs.ready;
  // these add lines too: wait for them before finding the middle
  const [autos, chats] = [useAutomations().isPending, useConversations().isPending];
  const middle = useMiddle(ready && !autos && !chats);
  const [typed, setTyped] = useState("");
  const [file, setFile] = useState<Parameters<typeof FilePanel>[0]["file"]>(null);
  const q = typed.trim();
  const matches = q.length < 3 ? [] : closest(jobs ?? [], q).slice(0, 3);
  return (
    <OpenFileProvider value={setFile}>
    <div className="flex min-h-0 flex-1">
    <div className="under-tabs relative min-h-0 min-w-0 flex-1 overflow-y-auto">
      <SidebarTrigger className="absolute top-3 left-3 max-md:hidden" />
      <div {...middle} className="mx-auto grid w-full max-w-3xl grid-cols-[minmax(0,1fr)] gap-5 px-4 pt-6 pb-6 md:pt-[var(--top)]">
        {/* beside the menu on a computer, and under More: here only once it's about to stop them */}
        {credit && (credit.paused || credit.usedPct >= 95) && (
          <div className="empty:hidden md:hidden">
            <CreditMeter />
          </div>
        )}
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-3xl font-semibold">What do you need?</h1>
          {/* a computer has these beside the page */}
          <Button variant="ghost" size="icon" className="-mr-2 size-11 text-muted-foreground md:hidden" aria-label="All chats and jobs" nativeButton={false} render={<Link href="/chats" />}>
            <HistoryIcon className="size-5" />
          </Button>
        </div>
        <div data-tip="home-box" data-tip-side="bottom">
          <PageAsk inline onTyped={setTyped} />
          {matches.length > 0 && (
            <div className="mt-2 rounded-2xl border bg-card px-4 py-1">
              <p className="pt-2 text-sm text-muted-foreground">{matches.length === 1 ? "A job for this" : "Jobs for this"}</p>
              {matches.map((j) => (
                <JobLine key={j.key} job={j} />
              ))}
            </div>
          )}
        </div>
        {/* together, so nothing moves under their finger as the lists come in */}
        {!ready ? (
          <Loading />
        ) : (
          <>
            <Now needs={needs} tasks={tasks} />
            <Jobs jobs={jobs} tasks={tasks} />
          </>
        )}
      </div>
    </div>
    <FilePanel file={file} onClose={() => setFile(null)} />
    <WelcomeDialog />
    </div>
    </OpenFileProvider>
  );
}

const closest = (jobs: SavedJob[], q: string) =>
  jobs
    .map((j) => ({ j, score: closeness(q, j.name, `${j.hint} ${j.group ?? ""}`) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.j);

type Work = { id: string; title: string; about: string; at: string; done: boolean; open: () => void };
// finished ones of a job for many clients they've looked at, on this device (a single one is read by opening its chat)
const SEEN = "emplio-seen-batches";
const seenBatches = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(SEEN) ?? "[]");
  } catch {
    return [];
  }
};

// What Emplio is on now, and what it finished in the last day that they haven't opened
function useWork(tasks: Task[], needs: ReturnType<typeof useNeeds>): Work[] {
  const router = useRouter();
  const openTask = useOpenTask();
  const me = useMe().data?.user.id;
  const chats = useConversations().data ?? [];
  const waiting = new Set(needs.tasks.map((t) => t.id));
  const inTasks = new Set(tasks.map((t) => t.workConversationId));
  // one nothing has touched for days isn't running: it's on the Tasks page
  const on = (t: Task) => stateOf(t).state === "doing" && (t.running || !!t.job || (t.status === "doing" && daysAway(t.updatedAt) >= -1));
  const fresh = (at: string) => Date.now() - Date.parse(at) < 86_400_000;
  const seen = seenBatches();
  const work = [...Map.groupBy(tasks.filter((t) => !t.assigneeId), batchOf)].flatMap(([key, g]): Work[] => {
    // with one that waits on them, its line is among those
    if (g.some((t) => waiting.has(t.id))) return [];
    const running = g.filter(on);
    const ended = g.filter((t) => t.status === "done" && t.unread && t.requesterId === me && fresh(t.doneAt ?? t.updatedAt));
    const t = running[0] ?? ended[0];
    if (!t || (!running.length && seen.includes(key))) return [];
    const done = !running.length;
    const several = g.length > 1;
    return [
      {
        id: key,
        title: several ? `${t.title} · ${many(g.length, "client")}` : [t.title, t.clientName].filter(Boolean).join(" · "),
        about: several ? doneOf(g) : done ? (headline(t.summary) || "Done") : (t.step ?? "Working on it"),
        at: done ? (t.doneAt ?? t.updatedAt) : t.updatedAt,
        done,
        open: () => {
          if (!several) return void openTask(t);
          if (done) localStorage.setItem(SEEN, JSON.stringify([key, ...seen].slice(0, 30)));
          router.push(batchHref(key));
        },
      },
    ];
  });
  const talk = chats
    .filter((c) => !inTasks.has(c.id) && !c.waiting && (c.running || (c.kind !== "main" && c.unread && !c.archived && fresh(c.updatedAt))))
    .map((c): Work => ({ id: c.id, title: c.title, about: c.running ? "Working on it" : "New reply", at: c.updatedAt, done: !c.running, open: () => router.push(`/chat/${c.id}`) }));
  return [...work, ...talk].sort((a, b) => Number(a.done) - Number(b.done) || b.at.localeCompare(a.at));
}

function Now({ needs, tasks }: { needs: ReturnType<typeof useNeeds>; tasks: Task[] }) {
  const work = useWork(tasks, needs);
  const [all, setAll] = useState(false);
  const few = useIsMobile() ? 3 : 5;
  const waiting = needLines(needs);
  const total = waiting + work.length;
  // one more than fits is shown, not hidden behind "1 more"
  const max = all || total <= few + 1 ? Infinity : few;
  if (!total) return null;
  return (
    <section aria-label="Going on now">
      <Need needs={needs} max={max} all={tasks} />
      {work.slice(0, Math.max(0, max - waiting)).map((w) => (
        <button key={w.id} type="button" onClick={w.open} className={cn(row, "min-h-15 cursor-pointer px-4 py-2 last:border-b-0")}>
          <span className="grid size-9 shrink-0 place-items-center">{w.done ? <CheckIcon className="size-5 text-primary" aria-label="Done" /> : <Spinner className="size-5 text-muted-foreground" />}</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate leading-snug font-medium">{w.title}</span>
            <span className="block truncate text-sm text-muted-foreground">{w.about}</span>
          </span>
          <ChevronRightIcon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
        </button>
      ))}
      {total > few + 1 && <More n={total - few} open={all} onClick={() => setAll(!all)} className="px-4" />}
    </section>
  );
}

const More = ({ n, open, onClick, className }: { n: number; open: boolean; onClick: () => void; className?: string }) => (
  <Button variant="ghost" className={cn("h-11 justify-start px-0 text-base font-normal text-muted-foreground hover:bg-transparent hover:text-foreground dark:hover:bg-transparent", className)} aria-expanded={open} onClick={onClick}>
    {open ? "Show less" : `${n} more`}
  </Button>
);

// Start, at a job's end: green words on a soft pill, so a list of them stays calm. Easy to hit: it takes taps from around it
export const startLook = "relative h-9 shrink-0 rounded-full bg-primary/12 px-4 text-base font-semibold text-primary after:absolute after:-inset-2 hover:bg-primary/20 hover:text-primary dark:hover:bg-primary/20";
const StartButton = (props: React.ComponentProps<typeof Button>) => (
  <Button variant="ghost" className={startLook} {...props}>
    Start
  </Button>
);
// the same, small: every job on Home has one
const Arrow = () => (
  <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary/12 text-primary" aria-hidden>
    <ArrowRightIcon className="size-4" />
  </span>
);

const repeats = (a: Automation) =>
  a.when === "schedule" ? everyWords(a.schedule ?? "") : a.when === "new client" ? "For each new client" : a.when === "trigger" ? "By itself, when something comes in" : "";

const line = "flex min-h-12 w-full cursor-pointer items-center gap-3 py-1.5 text-left text-base";
// a job on Home: its name, a few words on what it does (or when it repeats), and when it's due if that's near
function JobLine({ job, repeats }: { job: SavedJob; repeats?: string }) {
  const [open, setOpen] = useState(false);
  const days = job.dueOn ? daysAway(job.dueOn) : -1;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={line}>
        <span className="min-w-0 flex-1">
          <span className="block leading-snug break-words">{job.name}</span>
          {(repeats || job.hint) && <span className="block truncate text-sm text-muted-foreground">{repeats ? `↻ ${repeats}` : job.hint}</span>}
        </span>
        {days >= 0 && days <= 14 && <span className={cn("shrink-0 text-sm", days <= 3 ? "text-warning" : "text-muted-foreground")}>Due {dayText(job.dueOn!)}</span>}
        <Arrow />
      </button>
      <StartJobDialog job={job} open={open} onOpenChange={setOpen} />
    </>
  );
}

// what the list is, for someone who has never seen it. children: the search, once there's enough to search
const JobsTitle = ({ children }: { children?: React.ReactNode }) => (
  <div className="mb-3">
    <div className="flex items-center justify-between gap-3">
      <h2 className="font-sans text-lg font-semibold tracking-normal">Jobs</h2>
      {children}
    </div>
    <p className={cn("text-muted-foreground", children && "mt-1")}>Work Emplio does for you. Tap one to start.</p>
  </div>
);

// a kind of work shows this many (one more if that's all of them); with more jobs than LOTS, each kind is folded to a line
const FEW = 4;
const LOTS = 30;
// left and right on a computer, one under the other on a phone
const sides = "grid items-start gap-x-12 md:grid-cols-2";
type Group = { name: string; rows: React.ReactNode[] };

function Jobs({ jobs, tasks }: { jobs: SavedJob[]; tasks: Task[] }) {
  const queryClient = useQueryClient();
  const automations = useAutomations().data ?? [];
  const owner = useMe().data?.workspaces[0]?.role !== "member";
  const [auto, setAuto] = useState(false);
  const [find, setFind] = useState("");
  const run = useMutation({
    mutationFn: (a: Automation) => api(`/automations/${encodeURIComponent(a.name)}/run`, {}),
    onSuccess: () => (toast("Started"), queryClient.invalidateQueries({ queryKey: tasksQueryKey })),
    onError: (e) => toast.error(e.message),
  });
  const job = (j: SavedJob) => {
    const a = automations.find((x) => x.job === j.key && x.enabled);
    return <JobLine key={j.key} job={j} repeats={a && repeats(a)} />;
  };
  // work set to repeat from a chat, before there were jobs: it starts and shows here all the same
  const others = automations
    .filter((a) => !a.job && a.enabled && !a.error)
    .map((a) => {
      const title = (a.prompt.split("\n")[0] ?? a.name).replace(/^#+\s*/, "");
      return (
        <div key={`auto ${a.name}`} className={cn(line, "cursor-default")}>
          <button type="button" className="min-w-0 flex-1 cursor-pointer text-left disabled:cursor-default" disabled={!owner} onClick={() => setAuto(true)}>
            <span className="line-clamp-2 leading-snug break-words">{title}</span>
            <span className="block truncate text-sm text-muted-foreground">↻ {repeats(a)}</span>
          </button>
          {owner && (
            <button type="button" className="relative cursor-pointer after:absolute after:-inset-2 disabled:opacity-50" aria-label={`Start: ${title}`} disabled={run.isPending && run.variables?.name === a.name} onClick={() => run.mutate(a)}>
              <Arrow />
            </button>
          )}
        </div>
      );
    });
  const own = [...jobs.filter((j) => !j.readyMade).map(job), ...others];
  const groups: Group[] = [
    ...(own.length ? [{ name: "Yours", rows: own }] : []),
    ...[...Map.groupBy(jobs.filter((j) => j.readyMade), (j) => j.group ?? "Other")].map(([name, g]) => ({ name, rows: g.map(job) })),
  ];
  const total = jobs.length + others.length;
  const dialog = <AutomationsDialog open={auto} onOpenChange={setAuto} />;
  if (total <= LOTS)
    return (
      <section data-tip="home-jobs" data-tip-side="top" aria-label="Jobs">
        <Sample tasks={tasks} />
        <JobsTitle />
        <div className={sides}>
          {columns(groups).map((c, i) => (
            <div key={i} className="min-w-0">
              {c.map((g) => (
                <Kind key={g.name} {...g} />
              ))}
            </div>
          ))}
        </div>
        {dialog}
      </section>
    );
  const times = Map.groupBy(tasks, (t) => t.job);
  const most = jobs.filter((j) => times.has(j.key)).sort((a, b) => times.get(b.key)!.length - times.get(a.key)!.length).slice(0, 4);
  const found = closest(jobs, find);
  return (
    <section data-tip="home-jobs" data-tip-side="top" aria-label="Jobs">
      <JobsTitle>
        <Search quiet label="Find a job" value={find} onChange={setFind} />
      </JobsTitle>
      {find.trim() ? (
        found.length ? <div className={sides}>{found.map(job)}</div> : <p className="py-6 text-muted-foreground">No job by that name. Say what you need in the box above.</p>
      ) : (
        <>
          {most.length > 0 && <Heading>Used most</Heading>}
          <div className={sides}>{most.map(job)}</div>
          <div className={cn(sides, most.length > 0 && "mt-4")}>
            {columns(groups, () => 1).map((c, i) => (
              // on a phone the second carries on from the first: one line between them, not two
              <div key={i} className="min-w-0 border-t empty:hidden max-md:not-first:border-t-0">
                {c.map((g) => (
                  <Collapsible key={g.name} className="border-b">
                    <CollapsibleTrigger className="group flex min-h-14 w-full cursor-pointer items-center gap-3 text-left text-base font-medium">
                      <span className="min-w-0 flex-1 truncate">{g.name}</span>
                      <span className="font-normal text-muted-foreground">{g.rows.length}</span>
                      <ChevronDownIcon className="size-5 shrink-0 text-muted-foreground transition-transform group-data-panel-open:rotate-180" />
                    </CollapsibleTrigger>
                    <CollapsibleContent className="pb-2">{g.rows}</CollapsibleContent>
                  </Collapsible>
                ))}
              </div>
            ))}
          </div>
        </>
      )}
      {dialog}
    </section>
  );
}

// two columns about as long as each other, in the order they come; opening one never moves another across
function columns(groups: Group[], size = (g: Group) => 2 + Math.min(g.rows.length, FEW + 1)) {
  const half = groups.reduce((n, g) => n + size(g), 0) / 2;
  let n = 0;
  const left = groups.filter((g, i) => ((n += size(g)), i === 0 || n - size(g) / 2 <= half));
  return [left, groups.slice(left.length)];
}

function Kind({ name, rows }: Group) {
  const [all, setAll] = useState(false);
  const long = rows.length > FEW + 1;
  return (
    <div>
      <Heading>{name}</Heading>
      {long && !all ? rows.slice(0, FEW) : rows}
      {long && <More n={rows.length - FEW} open={all} onClick={() => setAll(!all)} />}
    </div>
  );
}

// The first day, nothing done yet: a job with sample files, so there's a result to see before giving any of their own
function Sample({ tasks }: { tasks: Task[] }) {
  const router = useRouter();
  const { newDraft } = useDraft();
  const accounting = useMe().data?.workspaces[0]?.kind === "accounting";
  const chats = useConversations().data;
  const show = useMutation({
    mutationFn: () => uploadSamples(SAMPLE_JOB!.files),
    onSuccess: (files) => {
      sessionStorage.setItem(SAY_TEXT, SAMPLE_JOB!.text);
      sessionStorage.setItem(SAY_FILES, JSON.stringify(files));
      newDraft();
      router.push("/chat");
    },
    onError: () => toast.error("Couldn't get the sample files. Try again."),
  });
  if (!SAMPLE_JOB || !accounting || tasks.length || !chats || chats.some((c) => c.kind !== "main")) return null;
  return (
    <div className="mb-2 flex items-center gap-3 rounded-2xl border border-primary/30 bg-primary/5 p-4">
      <div className="min-w-0 flex-1">
        <p className="font-semibold">See it work first</p>
        <p className="text-sm text-muted-foreground">{SAMPLE_JOB.about}</p>
      </div>
      <Button className="h-11 rounded-full px-5 text-base font-semibold" disabled={show.isPending} onClick={() => show.mutate()}>
        {show.isPending ? <Spinner /> : "Show me"}
      </Button>
    </div>
  );
}

// A job to start, right where it's listed: what it asks for is a dialog over the page, and it runs in the background while they stay here (a client's page)
export function JobRow({ job, client }: { job: SavedJob; client?: string }) {
  const [open, setOpen] = useState(false);
  const mine = new Set(useNeeds().tasks.map((t) => t.id));
  const taken = useTaken(job);
  // what's on now, to go to: the row itself is for starting another
  const on = (useTasks().data ?? []).filter((t) => t.job === job.key && !t.assigneeId && ["todo", "doing", "waiting", "review"].includes(t.status) && !(t.status === "todo" && t.dueAt && daysAway(t.dueAt) > 0) && (!client || t.client === client));
  const need = on.filter((t) => mine.has(t.id)).length;
  const all = on.length > 0 && need === on.length;
  // on a client's page: running or done for them. Anywhere else there's always someone to start it for: the firm itself, a new client
  const left = !job.forClient || !client || !taken.has(client);
  const days = job.dueOn ? daysAway(job.dueOn) : -1;
  const soon = left && days >= 0 && days <= 3;
  const about = [left && days >= 0 && days <= 14 && `Due ${dayText(job.dueOn!)}`, job.hint].filter(Boolean).join(". ");
  return (
    <div className={cn(row, "py-4 last:border-b-0")}>
      <div className="min-w-0 flex-1">
        <button type="button" onClick={() => setOpen(true)} className="block w-full cursor-pointer text-left">
          <span className="block text-lg leading-snug font-semibold break-words">{job.name}</span>
          {about && <span className={cn("block", soon ? "font-medium text-warning" : "text-muted-foreground")}>{about}</span>}
        </button>
        {on.length > 0 && (
          <Link
            href={on.length === 1 && on[0]!.workConversationId ? `/chat/${on[0]!.workConversationId}` : "/home"}
            className={cn("relative mt-1 inline-flex items-center gap-1 font-medium after:absolute after:-inset-x-2 after:-inset-y-2.5", all ? "text-warning" : "text-primary")}
          >
            {all ? `${need} ${need === 1 ? "needs" : "need"} you` : `${on.length} running`}
            <ChevronRightIcon className="size-4" />
          </Link>
        )}
      </div>
      {left ? (
        <StartButton onClick={() => setOpen(true)} aria-label={`Start: ${job.name}`} />
      ) : (
        taken.get(client!) !== "Already running" && (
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
