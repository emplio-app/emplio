"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AgentInfo,
  Task,
  TaskInput,
  TaskStatus,
  TeamMember,
} from "@emplio/shared";
import {
  BotIcon,
  BriefcaseIcon,
  CheckIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleSlashIcon,
  EllipsisIcon,
  ContrastIcon,
  LoaderCircleIcon,
  ClipboardListIcon,
  MessageSquareIcon,
  PlayIcon,
  PlusIcon,
  SearchIcon,
  SparklesIcon,
  Trash2Icon,
  UserIcon,
  XIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  Undo2Icon,
  WorkflowIcon,
  ArrowUpRightIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AskFloat, PageAsk } from "@/components/chat/composer";
import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Combobox,
  ComboboxCollection,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxInput,
  ComboboxItem,
  ComboboxLabel,
  ComboboxList,
  ComboboxTrigger,
  ComboboxValue,
} from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { useConfirm } from "@/components/confirm";
import { Textarea } from "@/components/ui/textarea";
import { ClientPicker } from "@/components/clients/client-picker";
import { PrivateSwitch } from "@/components/clients/clients-page";
import { api, processRunsQueryKey, recordsQueryKey, TASKS_URL, tasksQueryKey, useClients, useMe, useProjects, useTasks } from "@/lib/api";
import { inputText } from "@/lib/process-inputs";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { Repeating } from "@/components/tasks/repeating";
import { NeedsYou } from "@/components/tasks/needs-you";
import { WorkingNow } from "@/components/tasks/working-now";
import { RecordSheet } from "@/components/things/things";
import { daysAway, dayText } from "@/lib/when";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";

const STATUS: { value: TaskStatus; label: string }[] = [
  { value: "todo", label: "To do" },
  { value: "doing", label: "Doing" },
  { value: "waiting", label: "Waiting" },
  { value: "review", label: "Ready for review" },
  { value: "done", label: "Done" },
  { value: "cancelled", label: "Cancelled" },
  { value: "suggested", label: "Suggested" },
];
const AI = "ai";
// a picker value for one of Emplio's agents
const AGENT = "agent:";
// who the picker shows for a task, and what picking someone changes
const whoOf = (t: Pick<Task, "assigneeId" | "agent">) =>
  t.assigneeId ?? (t.agent ? AGENT + t.agent : AI);
const pick = (v: string): TaskInput =>
  v === AI
    ? { assigneeId: null, agent: null }
    : v.startsWith(AGENT)
      ? { assigneeId: null, agent: v.slice(AGENT.length) }
      : { assigneeId: v, agent: null };
const SHOW = [
  { value: "all", label: "Everyone" },
  { value: "mine", label: "Mine" },
  { value: "ai", label: "Emplio" },
];

// every word of the search somewhere in the task: its title, notes, who it's waiting on, who does it or asked
const matches = (t: Task, words: string[]) => {
  const text = [
    t.title,
    t.notes,
    t.waitingOn,
    t.clientName,
    t.assigneeId ? t.assigneeName : (t.agentName ?? "Emplio"),
    t.requesterName,
  ]
    .join(" ")
    .toLowerCase();
  return words.every((w) => text.includes(w));
};

// a suggestion (Emplio's own idea, waiting for Start or Hide) is neither open nor finished: it has its own group
const isOpen = (t: Task) => ["todo", "doing", "waiting", "review"].includes(t.status);
const isFinished = (t: Task) => t.status === "done" || t.status === "cancelled";
const isLate = (t: Task) =>
  isOpen(t) && !!t.dueAt && new Date(t.dueAt) < new Date();
// the date part of an ISO time, local, for <input type="date">
const dateOf = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-CA") : "";

function dueText(iso: string) {
  const d = new Date(iso);
  const days = Math.round(
    (new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) /
      86_400_000,
  );
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days === -1) return "Yesterday";
  return d.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    ...(d.getFullYear() !== new Date().getFullYear() && { year: "numeric" }),
  });
}

// soonest first, no due date last
const byDue = (a: Task, b: Task) =>
  (a.dueAt ?? "~").localeCompare(b.dueAt ?? "~") ||
  b.createdAt.localeCompare(a.createdAt);
const WEEK = 7 * 86_400_000;
// tasks a group shows before "Show N more"
const FEW = 5;

// Emplio's work in the words of its own list: what state it's in, then the latest line on it
const SAID: Record<TaskStatus, string> = { todo: "Idle", doing: "Working", waiting: "Needs input", review: "Ready for review", done: "Resolved", cancelled: "Stopped", suggested: "Suggested", hidden: "Hidden" };
// a day heading for the All view: Today, Yesterday, a weekday this week, else the date
function dayLabel(iso: string) {
  const n = -daysAway(iso);
  if (n <= 0) return "Today";
  if (n === 1) return "Yesterday";
  const d = new Date(iso);
  if (n < 7) return d.toLocaleDateString("en-GB", { weekday: "long" });
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(d.getFullYear() !== new Date().getFullYear() && { year: "numeric" }) });
}
// how long ago, short: 5m, 3h, 2d
function ago(iso: string) {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  return m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`;
}

// a task row's body: a link into its chat when it has one, else a button
function Open({ chat, onClick, className, children }: { chat: string | null; onClick: () => void; className: string; children: ReactNode }) {
  return chat ? (
    // from=tasks: its chat shows a way back here, filters kept (chat-view.tsx)
    <Link href={`/chat/${chat}?from=tasks`} className={className}>{children}</Link>
  ) : (
    <button type="button" onClick={onClick} className={className}>{children}</button>
  );
}

// one glance says where it is: dotted idle, spinning while Emplio works, half-filled when it needs you, ticked when done;
// a person's own task is a plain box to tick
function StatusIcon({ t }: { t: Task }) {
  if (t.status === "done") return <CircleCheckIcon className="size-5 text-muted-foreground" />;
  if (t.status === "suggested") return <SparklesIcon className="size-5 text-primary" />;
  if (t.status === "cancelled") return <CircleSlashIcon className="size-5 text-muted-foreground/60" />;
  if (t.status === "waiting") return <ContrastIcon className="size-5 text-warning" />;
  if (t.status === "review") return <CircleCheckIcon className="size-5 text-emerald-600 dark:text-emerald-400" />;
  if (t.running) return <LoaderCircleIcon className="size-5 animate-spin text-info" />;
  if (!t.assigneeId) return <CircleDashedIcon className="size-5 text-muted-foreground" />;
  return (
    <span className="grid size-[1.1rem] place-items-center rounded-[0.3rem] border-2 border-muted-foreground/40 group-hover:border-primary">
      <CheckIcon className="size-3 opacity-0 group-hover:opacity-40" strokeWidth={3} />
    </span>
  );
}

// Everything to be done in the business, by people and by Emplio, read top to bottom like a morning check:
// what needs you, what Emplio is on, what's coming up (and what repeats), and what got done this week.
// Opening one shows all of it, editable. Emplio adds and updates them from chats too.
// What changing a task needs, shared by the Work page and the task panel opened elsewhere (the Clients page).
function useTaskActions(onRemoved?: () => void) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const team = useQuery({
    queryKey: ["team"],
    queryFn: () => api<TeamMember[]>("/team"),
  });
  const agents = useQuery({
    queryKey: ["agents"],
    queryFn: () => api<AgentInfo[]>("/agents"),
  });
  const clients = useClients();
  const update = useMutation({
    // one at a time, each carrying the updatedAt the last one came back with: refused only when someone else changed it
    scope: { id: "task-edit" },
    mutationFn: ({ id, ...body }: TaskInput & { id: string }) =>
      api<Task>(
        `/tasks/${id}`,
        { ...body, updatedAt: queryClient.getQueryData<Task[]>(tasksQueryKey)?.find((t) => t.id === id)?.updatedAt },
        "PATCH",
      ),
    onSuccess: (t) => queryClient.setQueryData<Task[]>(tasksQueryKey, (old) => old?.map((x) => (x.id === t.id ? t : x))),
    // show it straight away; the server's answer replaces it
    onMutate: ({ id, ...body }) =>
      queryClient.setQueryData<Task[]>(tasksQueryKey, (old) =>
        old?.map((t) =>
          t.id === id
            ? {
                ...t,
                ...(body as Partial<Task>),
                ...(body.dueAt !== undefined && {
                  dueAt:
                    body.dueAt &&
                    new Date(`${body.dueAt}T18:00:00+05:30`).toISOString(),
                }),
                ...(body.client !== undefined && {
                  clientName:
                    clients.data?.find((c) => c.slug === body.client)?.name ??
                    null,
                }),
                ...(body.agent !== undefined && {
                  agentName:
                    agents.data?.find((a) => a.slug === body.agent)?.name ??
                    body.agent,
                }),
              }
            : t,
        ),
      ),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: tasksQueryKey });
      // a step done moves its process on
      void queryClient.invalidateQueries({ queryKey: processRunsQueryKey });
      // a client's or project's page lists its open tasks (and their history)
      void queryClient.invalidateQueries({ queryKey: recordsQueryKey });
    },
  });
  const start = useMutation({
    mutationFn: (id: string) => api<Task>(`/tasks/${id}/start`, {}),
    // the started task, as it now is, so the panel says so at once; you hear here and in a message when it's done
    onSuccess: (t) => {
      queryClient.setQueryData<Task[]>(tasksQueryKey, (old) => old?.map((x) => (x.id === t.id ? t : x)));
      toast.success("Emplio started on it", {
        description: "You'll get a message when it's done or needs you.",
        ...(t.workConversationId && { action: { label: "Open chat", onClick: () => router.push(`/chat/${t.workConversationId}`) } }),
      });
    },
    onSettled: () => Promise.all([queryClient.invalidateQueries({ queryKey: tasksQueryKey }), queryClient.invalidateQueries({ queryKey: recordsQueryKey })]),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/tasks/${id}`, undefined, "DELETE"),
    onMutate: (id) => {
      onRemoved?.();
      queryClient.setQueryData<Task[]>(tasksQueryKey, (old) =>
        old?.filter((t) => t.id !== id),
      );
    },
    onSettled: () => Promise.all([queryClient.invalidateQueries({ queryKey: tasksQueryKey }), queryClient.invalidateQueries({ queryKey: recordsQueryKey })]),
  });

  const people = [
    { value: AI, label: "Emplio" },
    ...(agents.data ?? []).map((a) => ({
      value: AGENT + a.slug,
      label: a.name,
    })),
    ...(team.data ?? []).map((m) => ({
      value: m.id,
      label: m.name ?? m.email,
    })),
  ];
  return { update, start, remove, people, clients };
}

export function TasksPage() {
  const { data: me } = useMe();
  const tasks = useTasks();
  const { update, start, people, clients } = useTaskActions();
  // The filters live in the address (?view=all&who=mine&client=<slug>&q=<words>), so a reload, a shared link or
  // coming back from a task's chat shows the same list. /tasks?client=<slug> is how the Clients page links here.
  const params = useSearchParams();
  const router = useRouter();
  // push: a step back can undo it (opening a task); filters replace, so back leaves the page rather than undoing each
  const setParams = (changes: Record<string, string | null>, push = false) => {
    // from the address as it is now, not as this render saw it: two changes close together both stay
    const next = new URLSearchParams(window.location.search);
    for (const [k, v] of Object.entries(changes)) if (v) next.set(k, v); else next.delete(k);
    const s = next.toString();
    (push ? router.push : router.replace)(s ? `/tasks?${s}` : "/tasks", { scroll: false });
  };
  const show = params.get("who") ?? "all";
  const setShow = (v: string) => setParams({ who: v === "all" ? null : v });
  const client = params.get("client") ?? "all";
  const setClient = (v: string) => setParams({ client: v === "all" ? null : v });
  // the way back from a task's chat comes here (chat-view.tsx BackToTasks)
  useEffect(() => sessionStorage.setItem(TASKS_URL, params.size ? `/tasks?${params}` : "/tasks"), [params]);
  const clientItems = [
    { value: "all", label: "All clients" },
    ...(clients.data ?? []).filter((c) => c.stageCategory !== "past" || c.slug === client).map((c) => ({ value: c.slug, label: c.name })),
  ];
  // typed into at once; into the address a moment after the typing stops
  const [query, setQuery] = useState(params.get("q") ?? "");
  useEffect(() => {
    if (query === (params.get("q") ?? "")) return;
    const t = setTimeout(() => setParams({ q: query || null }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);
  const filtered = show !== "all" || client !== "all" || !!query;
  const [searching, setSearching] = useState(false);
  const [showDone, setShowDone] = useState(false);
  // the groups opened past their first few
  const [more, setMore] = useState<string[]>([]);
  // the groups folded shut
  const [folded, setFolded] = useState<string[]>([]);
  // Today: only what needs a look now; All: every open task. A search always looks through all of them.
  const view = params.get("view") === "all" ? "all" : "today";
  const setView = (v: "today" | "all") => setParams({ view: v === "all" ? "all" : null, q: null });
  const projectList = useProjects();
  // /tasks?task=<id> (an @mentioned task clicked in a chat, or the short code Emplio knows it by): open it
  const asked = params.get("task");
  const askedTask = asked && (tasks.data?.find((t) => t.id.startsWith(asked))?.id ?? asked);
  // The open task is in the address too: opening adds a step, so back (or a phone's back swipe) closes it, and
  // closing takes that step back, so a reload doesn't open it again.
  const openId = askedTask;
  const pushed = useRef(false);
  const setOpenId = (id: string | null) => {
    if (id) {
      pushed.current = true;
      setParams({ task: id }, true);
    } else if (pushed.current) {
      pushed.current = false;
      router.back();
    } else setParams({ task: null });
  };
  const [confirmDialog, confirm] = useConfirm();

  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const all = (tasks.data ?? [])
    .filter((t) =>
      show === "mine"
        ? // the ones you do yourself, and Emplio's that wait on your word (asking Emplio for something doesn't make it yours)
          t.assigneeId === me?.user.id || (!t.assigneeId && t.status === "waiting" && t.requesterId === me?.user.id)
        : show === "ai"
          ? !t.assigneeId
          : true,
    )
    .filter((t) => client === "all" || t.client === client)
    .filter((t) => matches(t, words))
    .sort(byDue);
  const openTasks = all.filter(isOpen);
  // Emplio's ideas for me (or anyone's, for the owner), newest first: Start makes one its task, Hide drops it for good
  const suggested = all.filter((t) => t.status === "suggested").sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  // first in the list: what's waiting on me. Mine due by tonight, and Emplio's that stopped for my look
  const endOfToday = new Date().setHours(24, 0, 0, 0);
  const needsMe = (t: Task) =>
    (t.assigneeId === me?.user.id &&
      !!t.dueAt &&
      new Date(t.dueAt).getTime() < endOfToday) ||
    (!t.assigneeId && t.status === "waiting" && t.requesterId === me?.user.id);
  const needsYou = openTasks.filter(needsMe);
  const review = openTasks.filter((t) => t.status === "review" && !needsMe(t));
  const rest = openTasks.filter((t) => !needsMe(t) && t.status !== "review");
  // the Today view: what needs you, what's ready, then whatever is late, due today, stuck with someone else or due
  // this week; the rest is on track and only under All
  const days = (t: Task) => (t.dueAt ? daysAway(t.dueAt) : Infinity);
  const othersHold = rest.filter((t) => !!t.assigneeId && t.status === "waiting");
  const dated = rest.filter((t) => !othersHold.includes(t));
  const projectsSoon = (projectList.data ?? [])
    .filter((p) => p.status === "active" && p.dueOn && daysAway(p.dueOn) <= 7 && (client === "all" || p.client.slug === client))
    .sort((a, b) => a.dueOn!.localeCompare(b.dueOn!));
  const showing = words.length ? "all" : view;
  const groups =
    showing === "today"
      ? [
          { label: "Suggested", items: suggested },
          { label: "Late", items: dated.filter((t) => days(t) < 0) },
          { label: "Due today", items: dated.filter((t) => days(t) === 0) },
          { label: "Waiting on others", items: othersHold },
          { label: "This week", items: dated.filter((t) => days(t) > 0 && days(t) < 7) },
        ]
      : // All: the suggestions, then every open task by the day it last moved, latest first, like a feed
        [...openTasks]
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          .reduce<{ label: string; items: Task[] }[]>((acc, t) => {
            const label = dayLabel(t.updatedAt);
            const last = acc[acc.length - 1];
            if (last?.label === label) last.items.push(t);
            else acc.push({ label, items: [t] });
            return acc;
          }, [{ label: "Suggested", items: suggested }]);
  // first on Today: one card at a time for each of them (needs-you.tsx), mine due and Emplio's to answer or check
  const deck = showing === "today" ? [...needsYou, ...review] : [];
  const nothingToday = showing === "today" && !deck.length && !groups.some((g) => g.items.length) && !projectsSoon.length;
  // done this week, latest first (a search looks through all of them)
  const finished = all
    .filter(
      (t) =>
        isFinished(t) &&
        (words.length > 0 ||
          new Date(t.doneAt ?? t.createdAt).getTime() > endOfToday - WEEK),
    )
    .sort((a, b) =>
      (b.doneAt ?? b.createdAt).localeCompare(a.doneAt ?? a.createdAt),
    );
  const current = tasks.data?.find((t) => t.id === openId) ?? null;
  // done asks first, then offers an undo for a few seconds; reopening a done one needs neither
  const toggle = (t: Task) => {
    if (!isOpen(t)) return update.mutate({ id: t.id, status: "todo" });
    if (t.status === "review") return resolve(t);
    confirm({
      title: "Mark this done?",
      description: <>&ldquo;{t.title}&rdquo;</>,
      action: "Mark done",
      safe: true,
      onConfirm: () => {
        update.mutate({ id: t.id, status: "done" });
        toast("Marked done", {
          description: t.title,
          action: {
            label: "Undo",
            onClick: () => update.mutate({ id: t.id, status: t.status }),
          },
        });
      },
    });
  };

  const resolve = (t: Task) => {
    update.mutate({ id: t.id, status: "done" });
    toast("Resolved", { description: t.title, action: { label: "Undo", onClick: () => update.mutate({ id: t.id, status: t.status }) } });
  };

  // one of Emplio's older tasks with no chat of its own yet: it gets one now, and opens there
  const openOwnChat = async (t: Task) => {
    const { chatId } = await api<{ chatId: string | null }>(`/tasks/${t.id}/chat`, {});
    if (chatId) router.push(`/chat/${chatId}?from=tasks`);
    else setOpenId(t.id);
  };

  const row = (t: Task): ReactNode => {
    const mine = !!t.assigneeId;
    // Emplio's, not started yet (or only suggested): its details (when it starts, Start now), as its chat has nothing in it yet
    const details = mine || t.status === "suggested" || (t.status === "todo" && !t.running);
    // its own chat, never the one it came from (a check-in, say)
    const chat = details ? null : t.workConversationId;
    return (
      <li key={t.id} className="grid">
        <div className="group relative flex items-start gap-3 rounded-lg px-2 py-2.5 hover:bg-muted">
          <button
            type="button"
            onClick={() => toggle(t)}
            disabled={t.status === "suggested"}
            aria-label={isOpen(t) ? `Mark "${t.title}" done` : `Reopen "${t.title}"`}
            className="mt-0.5 grid size-5 shrink-0 place-items-center"
          >
            <StatusIcon t={t} />
          </button>
          {/* Emplio's work opens straight into its chat, where it happens; the rest (and the ⋯) open its details */}
          <Open chat={chat} onClick={() => (details ? setOpenId(t.id) : void openOwnChat(t))} className="grid min-w-0 flex-1 gap-0.5 text-left">
            <span className="flex items-start gap-3">
              <span className={cn("min-w-0 flex-1 text-[0.95rem] font-medium leading-snug", !isOpen(t) && "text-muted-foreground")}>
                {t.title}
              </span>
              <span className={cn("shrink-0 pt-0.5 text-xs text-muted-foreground", chat && "sm:group-hover:invisible sm:group-has-focus-visible:invisible")} title={new Date(t.updatedAt).toLocaleString()}>
                {ago(t.updatedAt)}
              </span>
            </span>
            <span className="truncate text-sm text-muted-foreground">
              {mine ? (
                <>
                  {t.assigneeName.split(" ")[0]}
                  {t.dueAt && <> · <span className={cn(isLate(t) && "text-destructive")}>Due {dueText(t.dueAt).toLowerCase()}</span></>}
                  {(t.waitingOn ? `Waiting on ${t.waitingOn}` : t.notes) && ` · ${t.waitingOn ? `Waiting on ${t.waitingOn}` : t.notes}`}
                </>
              ) : (
                <>
                  {/* "doing" with nothing at work on it (set by hand, or its run died) is idle, not working */}
                  <span className={cn(t.status === "waiting" && "text-warning")}>{t.status === "doing" && !t.running ? "Idle" : SAID[t.status]}</span>
                  {(t.status === "waiting" ? t.waitingOn : (t.summary ?? t.notes)) && ` · ${t.status === "waiting" ? t.waitingOn : (t.summary ?? t.notes)}`}
                </>
              )}
              {t.clientName && client === "all" && ` · ${t.clientName}`}
            </span>
          </Open>
          {chat && (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={`Details of "${t.title}"`}
              className="-my-1 shrink-0 text-muted-foreground sm:absolute sm:top-1.5 sm:right-1 sm:my-0 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
              onClick={() => setOpenId(t.id)}
            >
              <EllipsisIcon />
            </Button>
          )}
          {/* the one thing to do from the list: start Emplio on it, or sign off its work */}
          {!mine && (t.status === "todo" || t.status === "doing") && !t.running && (
            <Button size="sm" variant="outline" className="shrink-0 rounded-full" onClick={() => start.mutate(t.id)} disabled={start.isPending && start.variables === t.id}>
              Start
            </Button>
          )}
          {t.status === "review" && (
            <Button size="sm" variant="outline" className="shrink-0 rounded-full" onClick={() => resolve(t)}>
              Resolve
            </Button>
          )}
          {t.status === "suggested" && (
            <>
              <Button size="sm" variant="ghost" className="shrink-0 rounded-full text-muted-foreground" onClick={() => update.mutate({ id: t.id, status: "hidden" })}>
                Hide
              </Button>
              <Button size="sm" variant="outline" className="shrink-0 rounded-full" onClick={() => start.mutate(t.id)} disabled={start.isPending && start.variables === t.id}>
                Start
              </Button>
            </>
          )}
        </div>
      </li>
    );
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <AskFloat />
      <header
        className="flex h-14 shrink-0 items-center gap-2 border-b px-3"
        data-tip="work-page"
        data-tip-side="bottom"
      >
        <SidebarTrigger />
        <h1 className="px-2 font-sans text-sm font-medium tracking-normal max-md:px-1">
          Tasks
        </h1>
        <div className="ml-auto flex min-w-0 items-center gap-2">
          <Button variant="ghost" size="icon-sm" aria-label="Search tasks" onClick={() => setSearching(true)}>
            <SearchIcon />
          </Button>
          {clientItems.length > 1 && (
            <ClientPicker
              items={clientItems}
              value={client}
              onChange={setClient}
              size="sm"
              icon
              label="Which client"
              className={cn("w-32 sm:w-44", client !== "all" && "border-primary/40 bg-primary/5")}
            />
          )}
          <Select
            items={SHOW}
            value={show}
            onValueChange={(v) => v && setShow(v)}
          >
            <SelectTrigger
              size="sm"
              aria-label="Whose tasks"
              className="w-28 sm:w-32"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SHOW.map((s) => (
                <SelectItem key={s.value} value={s.value}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {filtered && (
            <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => (setQuery(""), setSearching(false), setParams({ who: null, client: null, q: null }))}>
              <XIcon />
              <span className="max-sm:sr-only">Clear</span>
            </Button>
          )}
        </div>
      </header>

      <div className="under-tabs flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div className="mx-auto grid w-full max-w-3xl grid-cols-[minmax(0,1fr)] gap-4 px-4 py-4 sm:gap-6 sm:py-6">
          <div role="tablist" aria-label="Which tasks" className="flex items-center gap-1">
            {(["today", "all"] as const).map((v) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={showing === v}
                onClick={() => (setView(v), setQuery(""), setSearching(false))}
                className={cn(
                  "rounded-lg px-2.5 py-1 font-heading text-lg font-semibold tracking-tight transition-colors",
                  showing === v ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {v === "today" ? "Today" : "All"}
              </button>
            ))}
          </div>

          <QuickAdd people={people} clientId={client === "all" ? null : client} />

          {(searching || !!query) && <div className="flex shrink-0 items-center gap-2">
            <InputGroup className="flex-1">
              <InputGroupAddon>
                <SearchIcon />
              </InputGroupAddon>
              <InputGroupInput
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search tasks"
                aria-label="Search tasks"
                autoFocus
                onKeyDown={(e) => e.key === "Escape" && (setQuery(""), setSearching(false))}
              />
              {(query || searching) && (
                <InputGroupAddon align="inline-end">
                  <InputGroupButton
                    size="icon-xs"
                    onClick={() => (setQuery(""), setSearching(false))}
                    aria-label="Close search"
                  >
                    <XIcon />
                  </InputGroupButton>
                </InputGroupAddon>
              )}
            </InputGroup>
          </div>}

          {tasks.isPending ? (
            <div className="grid gap-3">
              {Array.from({ length: 5 }, (_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
              <WorkingNow />
              <NeedsYou
                items={deck}
                onDone={(t) => (t.status === "review" ? resolve(t) : update.mutate({ id: t.id, status: "done" }))}
                onTomorrow={(t) => update.mutate({ id: t.id, dueAt: new Date(Date.now() + 86_400_000).toLocaleDateString("en-CA") })}
                onDetails={(t) => setOpenId(t.id)}
              />
              {groups
                .filter((g) => g.items.length)
                .map((g) => (
                  <section key={g.label} className="grid gap-1">
                    {/* each group folds away under its heading */}
                    <h2 className="font-sans text-sm font-normal tracking-normal">
                      <button
                        type="button"
                        onClick={() => setFolded(folded.includes(g.label) ? folded.filter((l) => l !== g.label) : [...folded, g.label])}
                        aria-expanded={!folded.includes(g.label)}
                        className="flex items-center gap-1.5 px-2 pb-1 text-muted-foreground hover:text-foreground"
                      >
                        {g.label} · {g.items.length}
                        <ChevronRightIcon className={cn("size-4 transition-transform", !folded.includes(g.label) && "rotate-90")} />
                      </button>
                    </h2>
                    <Collapsible open={!folded.includes(g.label)}>
                      <CollapsibleContent className="grid">
                        {/* five at a time, the rest a tap away; a search shows every match */}
                        <ul className="grid">
                          {(more.includes(g.label) || words.length ? g.items : g.items.slice(0, FEW)).map(row)}
                        </ul>
                        {g.items.length > FEW && !words.length && (
                          <button
                            type="button"
                            onClick={() => setMore(more.includes(g.label) ? more.filter((l) => l !== g.label) : [...more, g.label])}
                            className="justify-self-start px-2 pt-1 pl-10 text-sm text-muted-foreground hover:text-foreground"
                          >
                            {more.includes(g.label) ? "Show less" : `Show ${g.items.length - FEW} more`}
                          </button>
                        )}
                      </CollapsibleContent>
                    </Collapsible>
                  </section>
                ))}
              {showing === "today" && !!projectsSoon.length && (
                <section className="grid gap-1">
                  <h2 className="font-sans text-sm font-normal tracking-normal">
                    <button
                      type="button"
                      onClick={() => setFolded(folded.includes("projects") ? folded.filter((l) => l !== "projects") : [...folded, "projects"])}
                      aria-expanded={!folded.includes("projects")}
                      className="flex items-center gap-1.5 px-2 pb-1 text-muted-foreground hover:text-foreground"
                    >
                      Projects due soon · {projectsSoon.length}
                      <ChevronRightIcon className={cn("size-4 transition-transform", !folded.includes("projects") && "rotate-90")} />
                    </button>
                  </h2>
                  <Collapsible open={!folded.includes("projects")}>
                    <CollapsibleContent>
                      <ul className="grid">
                        {projectsSoon.map((p) => (
                          <li key={p.id}>
                            <Link
                              href={`?open=${encodeURIComponent(`projects/${p.slug}`)}`}
                              className="flex items-start gap-3 rounded-lg px-2 py-2.5 hover:bg-muted"
                            >
                              <BriefcaseIcon className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
                              <span className="grid min-w-0 flex-1 gap-0.5">
                                <span className="text-[0.95rem] font-medium leading-snug">{p.name}</span>
                                <span className="truncate text-sm text-muted-foreground">
                                  {p.client.name} ·{" "}
                                  <span className={cn(daysAway(p.dueOn!) < 0 && "text-destructive")}>{dayText(p.dueOn!, { late: daysAway(p.dueOn!) < 0 })}</span>
                                  {p.lead && ` · ${p.lead.name} leads`}
                                </span>
                              </span>
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </CollapsibleContent>
                  </Collapsible>
                </section>
              )}
              {nothingToday && (
                <div className="grid justify-items-center gap-2 py-12 text-center">
                  <span className="grid size-12 place-items-center rounded-full bg-muted">
                    <CheckIcon className="size-5 text-muted-foreground" />
                  </span>
                  <p className="text-sm font-medium">You&rsquo;re all caught up</p>
                  <p className="max-w-xs text-sm text-muted-foreground">
                    Nothing is late, due or waiting on you this week.{" "}
                    {!!openTasks.length && (
                      <button type="button" className="underline underline-offset-2" onClick={() => setView("all")}>
                        See all {openTasks.length} open tasks
                      </button>
                    )}
                  </p>
                </div>
              )}
              {showing === "all" && !words.length && <Repeating />}
              {!openTasks.length && words.length > 0 && (
                <p className="py-12 text-center text-sm text-muted-foreground">
                  No open tasks match &ldquo;{query.trim()}&rdquo;.
                </p>
              )}
              {!openTasks.length && !words.length && showing === "all" && (
                <div className="grid justify-items-center gap-2 py-12 text-center">
                  <span className="grid size-12 place-items-center rounded-full bg-muted">
                    <ClipboardListIcon className="size-5 text-muted-foreground" />
                  </span>
                  <p className="text-sm font-medium">Nothing to do</p>
                  <p className="max-w-xs text-sm text-muted-foreground">
                    Add a task above, or just tell Emplio in a chat, like
                    &quot;remind Raj to send the quote by Friday&quot;.
                  </p>
                </div>
              )}
              {showing === "all" && !!finished.length && (
                <section className="grid gap-1">
                  <button
                    type="button"
                    onClick={() => setShowDone(!showDone)}
                    className="flex items-center gap-1.5 justify-self-start px-2 pb-1 text-sm text-muted-foreground hover:text-foreground"
                  >
                    Resolved · {finished.length}
                    <ChevronRightIcon className={cn("size-4 transition-transform", showDone && "rotate-90")} />
                  </button>
                  <Collapsible open={showDone}>
                    <CollapsibleContent>
                      <ul className="grid">
                        {finished.slice(0, 50).map(row)}
                      </ul>
                    </CollapsibleContent>
                  </Collapsible>
                </section>
              )}
            </div>
          )}
        </div>
      </div>

      <TaskSheet id={openId} onClose={() => setOpenId(null)} />
      {/* a project opened from Today (?open=projects/x) */}
      <RecordSheet />
      {confirmDialog}
    </div>
  );
}

// One task's panel, by id (null: closed): on the Work page and wherever a task is clicked.
export function TaskSheet({ id, onClose }: { id: string | null; onClose: () => void }) {
  const tasks = useTasks();
  const open = !!tasks.data?.some((t) => t.id === id);
  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full gap-0 sm:max-w-md">{id && <TaskPanel id={id} onRemoved={onClose} />}</SheetContent>
    </Sheet>
  );
}

// What's inside a task's panel, for a sheet of its own or another panel that shows it in place (a client's), with a
// way back to that one.
export function TaskPanel({ id, onRemoved, back }: { id: string; onRemoved: () => void; back?: { label: string; onClick: () => void } }) {
  const tasks = useTasks();
  const { update, start, remove, people, clients } = useTaskActions(onRemoved);
  const [confirmDialog, confirm] = useConfirm();
  const queryClient = useQueryClient();
  // sent back, this task is cancelled and the earlier step's new one takes over
  const sendBack = useMutation({
    mutationFn: ({ runId, note }: { runId: string; note: string }) => api(`/process-runs/${runId}/back`, { note }),
    // this task is cancelled now: the panel closes, the earlier step's new task is in the list
    onSuccess: () => {
      toast.success("Sent back");
      onRemoved();
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: tasksQueryKey });
      void queryClient.invalidateQueries({ queryKey: processRunsQueryKey });
      void queryClient.invalidateQueries({ queryKey: recordsQueryKey });
    },
  });
  const current =tasks.data?.find((t) => t.id === id) ?? null;
  return (
    <>
      {back && (
        <div className="border-b px-2 py-1.5 pr-12">
          <Button variant="ghost" size="sm" onClick={back.onClick} className="max-w-full gap-1 text-muted-foreground">
            <ChevronLeftIcon />
            <span className="truncate">{back.label}</span>
          </Button>
        </div>
      )}
      {current && (
        <TaskDetails
          key={current.id}
          t={current}
          people={people}
          clients={(clients.data ?? []).map((c) => ({ value: c.slug, label: c.name }))}
          onChange={(body) => {
            update.mutate({ id: current.id, ...body });
            // done: nothing left to do here, so the panel closes
            if (body.status === "done") onRemoved();
          }}
          onRemove={() =>
            confirm({
              title: "Delete this task?",
              description: (
                <>
                  &ldquo;{current.title}&rdquo; will be deleted for everyone. To keep a record, mark it cancelled instead.
                </>
              ),
              onConfirm: () => remove.mutate(current.id),
            })
          }
          onStart={() => start.mutate(current.id)}
          starting={start.isPending}
          error={update.error?.message ?? start.error?.message ?? remove.error?.message ?? sendBack.error?.message}
          onSendBack={(note) => sendBack.mutate({ runId: current.process!.runId, note })}
        />
      )}
      {current && <PageAsk sheet open={{ kind: "task", title: current.title, ref: current.id }} />}
      {confirmDialog}
    </>
  );
}

type People = { value: string; label: string }[];

// An OK step that isn't OK: back to the step the process names, with what to fix.
function SendBack({ to, onSend }: { to: string; onSend: (note: string) => void }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="outline" size="sm" className="min-w-0 max-w-full justify-self-start" title={`Send back to “${to}”`} />}>
        <Undo2Icon />
        <span className="truncate">Send back to &ldquo;{to}&rdquo;</span>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80">
        <form
          className="grid gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            onSend(note.trim());
            setOpen(false);
            setNote("");
          }}
        >
          <Label htmlFor="send-back-note">What needs fixing?</Label>
          <Textarea id="send-back-note" autoFocus value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Use the new registered address" className="min-h-20" />
          <Button type="submit" size="sm">
            Send back
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}

// Emplio first, then its agents, then the team, each under its own heading; a search box on top, as a business can
// have dozens of agents (the plain list ran off the screen)
const KINDS = [
  { value: "Emplio", is: (v: string) => v === AI, Icon: SparklesIcon },
  { value: "Agents", is: (v: string) => v.startsWith(AGENT), Icon: BotIcon },
  {
    value: "People",
    is: (v: string) => v !== AI && !v.startsWith(AGENT),
    Icon: UserIcon,
  },
];

function WhoSelect({
  people,
  value,
  onChange,
  className,
}: {
  people: People;
  value: string;
  onChange: (v: string) => void;
  className?: string;
}) {
  const groups = KINDS.map((k) => ({
    ...k,
    items: people.filter((p) => k.is(p.value)),
  })).filter((g) => g.items.length);
  return (
    <Combobox
      items={groups}
      value={people.find((p) => p.value === value) ?? null}
      itemToStringLabel={(p: People[number]) => p.label}
      isItemEqualToValue={(a: People[number], b: People[number]) =>
        a.value === b.value
      }
      onValueChange={(p: People[number] | null) => p && onChange(p.value)}
    >
      <ComboboxTrigger
        aria-label="Who does it"
        render={
          <Button
            variant="outline"
            className={cn("justify-between gap-2 px-3 font-normal", className)}
          />
        }
      >
        <span className="truncate">
          <ComboboxValue />
        </span>
      </ComboboxTrigger>
      <ComboboxContent className="w-72 max-w-(--available-width)">
        <ComboboxInput
          showTrigger={false}
          placeholder="Search people and agents"
        />
        <ComboboxEmpty>Nobody matches.</ComboboxEmpty>
        <ComboboxList>
          {(g: (typeof groups)[number]) => (
            <ComboboxGroup key={g.value} items={g.items}>
              {g.value !== "Emplio" && <ComboboxLabel>{g.value}</ComboboxLabel>}
              <ComboboxCollection>
                {(p: People[number]) => (
                  <ComboboxItem key={p.value} value={p}>
                    <g.Icon className="text-muted-foreground" />
                    <span className="truncate">{p.label}</span>
                  </ComboboxItem>
                )}
              </ComboboxCollection>
            </ComboboxGroup>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

// The add box: type what's to be done, Enter. Who and when are optional (default: the AI, no date).
function QuickAdd({ people, clientId }: { people: People; clientId: string | null }) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState("");
  const [who, setWho] = useState(AI);
  const [due, setDue] = useState("");
  const add = useMutation({
    mutationFn: (body: TaskInput) => api<Task>("/tasks", body),
    onSuccess: (task) => {
      setTitle("");
      setDue("");
      queryClient.setQueryData<Task[]>(tasksQueryKey, (old) => [
        ...(old ?? []),
        task,
      ]);
      void queryClient.invalidateQueries({ queryKey: tasksQueryKey });
      void queryClient.invalidateQueries({ queryKey: recordsQueryKey });
    },
  });
  return (
    <form
      className="grid gap-2 rounded-xl border bg-background p-1.5 shadow-xs focus-within:ring-2 focus-within:ring-ring/30"
      onSubmit={(e) => {
        e.preventDefault();
        if (title.trim())
          add.mutate({ title, ...pick(who), dueAt: due || null, client: clientId });
      }}
    >
      <div className="flex items-center gap-2 px-1">
        <PlusIcon className="size-4 shrink-0 text-muted-foreground" />
        <input
          aria-label="New task"
          placeholder="Add a task, e.g. Send Acme the revised quote"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="h-8 min-w-0 flex-1 bg-transparent text-sm text-ellipsis outline-none placeholder:text-muted-foreground"
        />
      </div>
      {/* who and when only once there is something to add */}
      {!!title.trim() && <div className="flex flex-wrap items-center gap-2">
        <WhoSelect
          people={people}
          value={who}
          onChange={setWho}
          className="min-w-0 flex-1 sm:w-44 sm:flex-none"
        />
        <Input
          type="date"
          aria-label="Due"
          value={due}
          onChange={(e) => setDue(e.target.value)}
          className="min-w-0 flex-1 sm:w-40 sm:flex-none"
        />
        {/* on a phone a row of its own, so the person and the date each get half the width (the date was cut off) */}
        <Button
          type="submit"
          size="sm"
          className="ml-auto max-sm:w-full"
          disabled={add.isPending || !title.trim()}
        >
          Add task
        </Button>
      </div>}
      {add.error && (
        <p className="px-1 text-sm text-destructive">{add.error.message}</p>
      )}
    </form>
  );
}

// One task, every field editable; text fields save when you leave them.
// the client's project this task is part of (its open ones, and the one it's on)
function ProjectSelect({ t, onChange }: { t: Task; onChange: (body: TaskInput) => void }) {
  const projects = useProjects({ client: t.client! }).data ?? [];
  const items = [{ value: "none", label: "No project" }, ...projects.map((p) => ({ value: p.slug, label: p.name })), ...(t.project && !projects.some((p) => p.slug === t.project!.slug) ? [{ value: t.project.slug, label: t.project.name }] : [])];
  if (items.length < 2) return null;
  return (
    <>
      <Label className="text-muted-foreground">Project</Label>
      <Select items={items} value={t.project?.slug ?? "none"} onValueChange={(v) => v && onChange({ project: v === "none" ? null : (v as string) })}>
        <SelectTrigger aria-label="Project" className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {items.map((i) => (
            <SelectItem key={i.value} value={i.value}>
              {i.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  );
}

function TaskDetails({
  t,
  people,
  clients,
  onChange,
  onRemove,
  onStart,
  starting,
  error,
  onSendBack,
}: {
  t: Task;
  people: People;
  clients: People;
  onChange: (body: TaskInput) => void;
  onRemove: () => void;
  onStart: () => void;
  starting: boolean;
  error?: string;
  onSendBack?: (note: string) => void;
}) {
  const [title, setTitle] = useState(t.title);
  const [notes, setNotes] = useState(t.notes ?? "");
  const [waiting, setWaiting] = useState(t.waitingOn ?? "");
  const [more, setMore] = useState(false);
  // its chat, whenever it has one and isn't just waiting to start: what was done and where to reply
  const chat = t.workConversationId && !(!t.assigneeId && t.status === "todo") ? t.workConversationId : null;
  const created = new Date(t.createdAt).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
  });
  return (
    <>
      <SheetHeader className="gap-1 border-b pr-12">
        <SheetTitle className="sr-only">Task</SheetTitle>
        <textarea
          aria-label="Title"
          value={title}
          rows={1}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() =>
            title.trim() && title.trim() !== t.title && onChange({ title })
          }
          onKeyDown={(e) =>
            e.key === "Enter" && (e.preventDefault(), e.currentTarget.blur())
          }
          className="field-sizing-content resize-none bg-transparent font-heading text-lg font-semibold outline-none"
        />
        <SheetDescription>
          {t.requesterName ? `Asked by ${t.requesterName}` : "Added"} on{" "}
          {created}
          {t.chases > 0 &&
            ` · reminded ${t.chases} time${t.chases === 1 ? "" : "s"}`}
        </SheetDescription>
      </SheetHeader>

      <div className="grid flex-1 content-start gap-4 overflow-y-auto p-4">
        {t.summary && !t.assigneeId && <p className="text-sm text-muted-foreground">{t.summary}</p>}
        {/* from the moment Start is pressed: what it's doing and where to watch (its own chat, once it has one) */}
        {!t.assigneeId && (t.running || t.status === "doing") && (
          <div className="flex items-center gap-2 rounded-lg bg-primary/10 px-3 py-2 text-sm text-primary">
            <Spinner className="size-4 shrink-0" />
            <span className="min-w-0 flex-1">{t.workConversationId ? "Emplio is working on this now." : "Emplio is starting on this…"}</span>
            {t.workConversationId && (
              <Button variant="ghost" size="xs" className="shrink-0 text-primary hover:text-primary" nativeButton={false} render={<Link href={`/chat/${t.workConversationId}`} />}>
                Open chat
                <ArrowUpRightIcon />
              </Button>
            )}
          </div>
        )}
        {t.process && (
          <div className="grid gap-2 rounded-lg border bg-card px-3 py-2.5">
            <Link href={`/processes/${t.process.name}`} className="flex items-center gap-2 text-sm hover:underline">
              <WorkflowIcon className="size-4 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">
                Step {t.process.step} of {t.process.of} · {t.process.title}
              </span>
            </Link>
            <span className="h-1 overflow-hidden rounded-full bg-muted">
              <span className="block h-full rounded-full bg-primary" style={{ width: `${((t.process.step - 1) / t.process.of) * 100}%` }} />
            </span>
            {t.process.inputs.some((x) => x.value) && (
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-xs">
                {t.process.inputs
                  .filter((x) => x.value)
                  .map((x) => (
                    <Fragment key={x.key}>
                      <dt className="text-muted-foreground">{x.name}</dt>
                      <dd className="min-w-0 truncate">{inputText(x)}</dd>
                    </Fragment>
                  ))}
              </dl>
            )}
            {t.process.backTo && onSendBack && <SendBack to={t.process.backTo} onSend={onSendBack} />}
          </div>
        )}
        {/* the few things that matter, plainly; the rest folds under More */}
        <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-x-2 gap-y-0.5">
          <Label className="text-muted-foreground">Who</Label>
          <WhoSelect
            // an agent since archived or out of view still shows as its name
            people={people.some((p) => p.value === whoOf(t)) ? people : [...people, { value: whoOf(t), label: t.agentName ?? t.assigneeName }]}
            value={whoOf(t)}
            onChange={(v) => onChange(pick(v))}
            className="w-full border-transparent bg-transparent px-2 shadow-none hover:bg-muted dark:bg-transparent"
          />
          <Label htmlFor="task-due" className="text-muted-foreground">
            Due
          </Label>
          <Input id="task-due" type="date" value={dateOf(t.dueAt)} onChange={(e) => onChange({ dueAt: e.target.value || null })} className="w-full border-transparent bg-transparent px-2 shadow-none hover:bg-muted dark:bg-transparent" />
          <Label className="text-muted-foreground">Client</Label>
          <ClientPicker
            items={[{ value: "none", label: "No client" }, ...clients]}
            value={t.client ?? "none"}
            onChange={(v) => onChange({ client: v === "none" ? null : v })}
            className="w-full border-transparent bg-transparent px-2 shadow-none hover:bg-muted dark:bg-transparent"
          />
          {t.client && <ProjectSelect t={t} onChange={onChange} />}
          {(t.status === "waiting" || t.waitingOn) && (
            <>
              <Label htmlFor="task-waiting" className="text-muted-foreground">
                Waiting on
              </Label>
              <Input
                id="task-waiting"
                placeholder="e.g. Acme's purchase order"
                value={waiting}
                onChange={(e) => setWaiting(e.target.value)}
                onBlur={() => waiting !== (t.waitingOn ?? "") && onChange({ waitingOn: waiting || null })}
                className="w-full border-transparent bg-transparent px-2 shadow-none hover:bg-muted dark:bg-transparent"
              />
            </>
          )}
        </div>

        <Textarea
          id="task-notes"
          aria-label="Notes"
          placeholder="Notes: steps, links, or how it's usually done"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          onBlur={() => notes !== (t.notes ?? "") && onChange({ notes: notes || null })}
          className="min-h-28 border-transparent bg-muted/50 shadow-none dark:bg-muted/30"
        />

        <Collapsible open={more} onOpenChange={setMore}>
          <CollapsibleTrigger render={<Button variant="ghost" size="sm" className="-ml-2 text-muted-foreground" />}>
            More
            <ChevronDownIcon className={cn("transition-transform", more && "rotate-180")} />
          </CollapsibleTrigger>
          <CollapsibleContent className="grid gap-3 pt-2">
            <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-x-2">
              <Label className="text-muted-foreground">Status</Label>
              <Select items={STATUS} value={t.status} onValueChange={(v) => v && onChange({ status: v as TaskStatus })}>
                <SelectTrigger aria-label="Status" className="w-full border-transparent bg-transparent px-2 shadow-none hover:bg-muted dark:bg-transparent">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {STATUS.map((s) => (
                    <SelectItem key={s.value} value={s.value}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <PrivateSwitch
              on={t.private}
              what="Only owners, admins, who does it and who asked see this task (and, for a private client, the people who handle it)."
              onChange={(on) => onChange({ private: on })}
            />
            {t.conversationId && t.conversationId !== t.workConversationId && (
              <Button variant="ghost" size="sm" className="-ml-2 justify-self-start text-muted-foreground" nativeButton={false} render={<Link href={`/chat/${t.conversationId}`} />}>
                <MessageSquareIcon />
                The chat it came from
              </Button>
            )}
          </CollapsibleContent>
        </Collapsible>
        {error && <p className="text-sm text-destructive">{error}</p>}
      </div>

      <SheetFooter className="flex-row items-center border-t">
        <Button variant="ghost" size="icon-sm" aria-label="Delete" title="Delete" className="text-muted-foreground hover:text-destructive" onClick={onRemove}>
          <Trash2Icon />
        </Button>
        {chat && !(t.running || t.status === "doing") && (
          <Button variant="outline" size="sm" className="ml-auto" nativeButton={false} render={<Link href={`/chat/${chat}`} />} data-tip="t-work">
            <MessageSquareIcon />
            Open chat
          </Button>
        )}
        {!t.assigneeId && (t.status === "todo" || t.status === "waiting" || t.status === "suggested") && (
          <Button
            size="sm"
            className={cn(!(chat && !t.running) && "ml-auto")}
            onClick={onStart}
            disabled={starting}
            data-tip="t-start"
          >
            <PlayIcon />
            Start now
          </Button>
        )}
        {t.status === "suggested" ? (
          <Button size="sm" variant="outline" onClick={() => onChange({ status: "hidden" })}>
            Hide
          </Button>
        ) : (
        <Button
          size="sm"
          className={cn(!(!t.assigneeId && (t.status === "todo" || t.status === "waiting")) && !(chat && !(t.running || t.status === "doing")) && "ml-auto")}
          variant={isOpen(t) && t.assigneeId ? "default" : "outline"}
          onClick={() => {
            onChange({ status: isOpen(t) ? "done" : "todo" });
            if (isOpen(t))
              toast("Marked done", {
                description: t.title,
                action: {
                  label: "Undo",
                  onClick: () => onChange({ status: t.status }),
                },
              });
          }}
        >
          <CheckIcon />
          {isOpen(t) ? "Mark done" : "Reopen"}
        </Button>
        )}
      </SheetFooter>
    </>
  );
}
