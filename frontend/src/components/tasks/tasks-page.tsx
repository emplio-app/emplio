"use client";

import type { Task, TaskInput, TeamMember } from "@emplio/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, ChevronLeftIcon, MessageSquareIcon, MoreHorizontalIcon, PencilIcon, PlayIcon, PlusIcon, Trash2Icon } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { PageAsk } from "@/components/chat/composer";
import { ClientPicker } from "@/components/clients/client-picker";
import { PrivateSwitch } from "@/components/clients/parts";
import { useConfirm } from "@/components/confirm";
import { DatePicker } from "@/components/date-picker";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { api, recordsQueryKey, tasksQueryKey, useClients, useMe, useTasks } from "@/lib/api";
import { cn } from "@/lib/utils";
import { dayText, daysAway } from "@/lib/when";

// A task: something to do later, by a person or by Emplio. One box to add, one list, the soonest first. Work under way
// and what waits on them is on Home.

const AI = "ai";
const isOpen = (t: Task) => !t.following && ["todo", "doing", "waiting", "review"].includes(t.status);
// the date part of an ISO time, local, for the date picker
const dateOf = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-CA") : "");
// for another day: tomorrow on, unless Emplio has already begun it. No date counts as today
const isLater = (t: Task) => !!t.dueAt && daysAway(t.dueAt) > 0 && !(!t.assigneeId && (t.running || t.status !== "todo"));
const byDue = (a: Task, b: Task) => (a.dueAt ?? "9").localeCompare(b.dueAt ?? "9") || b.createdAt.localeCompare(a.createdAt);

// What changing a task needs, here and in the panel opened from a client's page
function useTaskActions(onRemoved?: () => void) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const team = useQuery({ queryKey: ["team"], queryFn: () => api<TeamMember[]>("/team") });
  const clients = useClients();
  // a client's page lists its open tasks (and their history)
  const refresh = () => Promise.all([queryClient.invalidateQueries({ queryKey: tasksQueryKey }), queryClient.invalidateQueries({ queryKey: recordsQueryKey })]);
  const put = (t: Task) => queryClient.setQueryData<Task[]>(tasksQueryKey, (old) => old?.map((x) => (x.id === t.id ? t : x)));
  const update = useMutation({
    // one at a time, each carrying the updatedAt the last one came back with: refused only when someone else changed it
    scope: { id: "task-edit" },
    mutationFn: ({ id, ...body }: TaskInput & { id: string }) => api<Task>(`/tasks/${id}`, { ...body, updatedAt: queryClient.getQueryData<Task[]>(tasksQueryKey)?.find((t) => t.id === id)?.updatedAt }, "PATCH"),
    onSuccess: put,
    // show it straight away; the server's answer replaces it
    onMutate: ({ id, ...body }) =>
      queryClient.setQueryData<Task[]>(tasksQueryKey, (old) =>
        old?.map((t) =>
          t.id === id
            ? {
                ...t,
                ...(body as Partial<Task>),
                ...(body.dueAt !== undefined && { dueAt: body.dueAt && new Date(`${body.dueAt}T18:00:00`).toISOString() }),
                ...(body.client !== undefined && { clientName: clients.data?.find((c) => c.slug === body.client)?.name ?? null }),
              }
            : t,
        ),
      ),
    onError: (e) => toast.error(e.message),
    onSettled: refresh,
  });
  const start = useMutation({
    mutationFn: (id: string) => api<Task>(`/tasks/${id}/start`, {}),
    onSuccess: (t) => {
      put(t);
      if (t.workConversationId) router.push(`/chat/${t.workConversationId}`);
    },
    onError: (e) => toast.error(e.message),
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/tasks/${id}`, undefined, "DELETE"),
    onMutate: (id) => {
      onRemoved?.();
      queryClient.setQueryData<Task[]>(tasksQueryKey, (old) => old?.filter((t) => t.id !== id));
    },
    onError: (e) => toast.error(e.message),
    onSettled: refresh,
  });
  const done = (t: Task) => {
    if (!isOpen(t)) return update.mutate({ id: t.id, status: "todo" });
    update.mutate({ id: t.id, status: "done" });
    toast("Marked done", { description: t.title, action: { label: "Undo", onClick: () => update.mutate({ id: t.id, status: t.status }) } });
  };
  const people = [{ value: AI, label: "Emplio" }, ...(team.data ?? []).map((m) => ({ value: m.id, label: m.name ?? m.email }))];
  return { update, start, remove, done, people, clients };
}
type People = { value: string; label: string }[];

// Tasks as rows: tick, what, who and when, Start on Emplio's own, and the rest under the dots
export function TaskList({ tasks, onOpen, client = true }: { tasks: Task[]; onOpen: (id: string) => void; client?: boolean }) {
  const me = useMe().data?.user.id;
  const { start, remove, done } = useTaskActions();
  const [dialog, confirm] = useConfirm();
  const row = (t: Task) => {
    const begun = !t.assigneeId && (t.running || t.status !== "todo");
    const late = isOpen(t) && t.dueAt && daysAway(t.dueAt) < 0;
    const state = !isOpen(t) ? "" : t.running ? "Working" : begun && t.status !== "doing" ? "Needs you" : "";
    const inside = (
      <>
        <span className={cn("block font-medium", !isOpen(t) && "text-muted-foreground line-through")}>{t.title}</span>
        <span className="block truncate text-sm text-muted-foreground">
          {t.assigneeId ? (t.assigneeId === me ? "You" : t.assigneeName) : "Emplio"}
          {state ? <span className={cn(state === "Needs you" && "text-warning")}> · {state}</span> : t.dueAt && isOpen(t) && <span className={cn(late && "text-destructive")}> · {dayText(t.dueAt, { late: true })}</span>}
          {client && t.clientName && ` · ${t.clientName}`}
        </span>
      </>
    );
    return (
      <li key={t.id} className="flex min-h-16 items-center gap-2 border-b py-2 last:border-b-0">
        <button type="button" onClick={() => done(t)} aria-label={isOpen(t) ? `Mark done: ${t.title}` : `Not done: ${t.title}`} className="group -ml-2.5 grid size-11 shrink-0 cursor-pointer place-items-center">
          <span className={cn("grid size-6 place-items-center rounded-full border-2", isOpen(t) ? "border-muted-foreground/40 group-hover:border-primary" : "border-primary bg-primary text-primary-foreground")}>
            {!isOpen(t) && <CheckIcon className="size-3.5" strokeWidth={3} />}
          </span>
        </button>
        {/* what Emplio has begun opens in its chat, where the work is */}
        {begun && t.workConversationId ? (
          <Link href={`/chat/${t.workConversationId}`} className="min-w-0 flex-1">
            {inside}
          </Link>
        ) : (
          <button type="button" onClick={() => onOpen(t.id)} className="min-w-0 flex-1 cursor-pointer text-left">
            {inside}
          </button>
        )}
        {!t.assigneeId && t.status === "todo" && !t.running && (
          <Button variant="outline" className="h-10 px-4" disabled={start.isPending && start.variables === t.id} onClick={() => start.mutate(t.id)}>
            Start
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="ghost" size="icon" className="-mr-2 size-10 shrink-0 text-muted-foreground" aria-label={`Change or delete: ${t.title}`} />}>
            <MoreHorizontalIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-40">
            <DropdownMenuItem onClick={() => onOpen(t.id)}>
              <PencilIcon />
              Change
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onClick={() => confirm({ title: "Delete this task?", description: <>&ldquo;{t.title}&rdquo; will be deleted for everyone.</>, onConfirm: () => remove.mutate(t.id) })}>
              <Trash2Icon />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </li>
    );
  };

  return (
    <>
      <ul>{tasks.map(row)}</ul>
      {dialog}
    </>
  );
}

export function TasksPage() {
  const tasks = useTasks();
  const { people } = useTaskActions();
  const router = useRouter();
  const params = useSearchParams();
  const [shown, setShown] = useState(40);
  const [showLater, setShowLater] = useState(false);
  const [showDone, setShowDone] = useState(false);
  // /tasks?task=<id>, or the short code Emplio knows it by: open it. In the address, so back closes it
  const asked = params.get("task");
  const openId = asked && (tasks.data?.find((t) => t.id.startsWith(asked))?.id ?? asked);
  const show = (id: string | null) => (id ? router.push(`/tasks?task=${id}`, { scroll: false }) : router.replace("/tasks", { scroll: false }));

  // a job that was started is on Home, not here
  const open = (tasks.data ?? []).filter((t) => isOpen(t) && !t.job).sort(byDue);
  const today = open.filter((t) => !isLater(t));
  const later = open.filter(isLater);
  const finished = (tasks.data ?? []).filter((t) => t.status === "done" && !t.job).sort((a, b) => (b.doneAt ?? b.updatedAt).localeCompare(a.doneAt ?? a.updatedAt)).slice(0, 30);

  return (
    <div className="under-tabs relative min-h-0 flex-1 overflow-y-auto">
      <SidebarTrigger className="absolute top-3 left-3" />
      <div className="mx-auto grid w-full max-w-3xl grid-cols-[minmax(0,1fr)] gap-4 px-4 pt-4 pb-4 md:pt-14">
        <h1 className="text-2xl font-semibold">Tasks</h1>
        {/* one added for another day opens that list, so it is seen to be there */}
        <QuickAdd people={people} onAdded={(t) => isLater(t) && setShowLater(true)} />
        {!tasks.data ? (
          <div className="grid gap-3">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : (
          <div>
            <TaskList tasks={today.slice(0, shown)} onOpen={show} />
            {!today.length && (
              <div className="grid gap-1 py-14 text-center">
                <p className="font-medium">{later.length ? "Nothing for today" : "Nothing to do"}</p>
                <p className="text-sm text-muted-foreground">Add something for you, your team or Emplio.</p>
              </div>
            )}
            {today.length > shown && (
              <Button variant="ghost" className="text-muted-foreground" onClick={() => setShown(shown + 40)}>
                Show more
              </Button>
            )}
            {later.length > 0 && (
              <div>
                <Button variant="ghost" className="mt-2 -ml-2.5 h-10 text-muted-foreground" aria-expanded={showLater} onClick={() => setShowLater(!showLater)}>
                  {showLater ? "Hide upcoming" : "Show upcoming"}
                </Button>
                {showLater && <TaskList tasks={later} onOpen={show} />}
              </div>
            )}
            {finished.length > 0 && (
              <>
                <Button variant="ghost" className="mt-2 -ml-2.5 h-10 text-muted-foreground" onClick={() => setShowDone(!showDone)}>
                  {showDone ? "Hide done" : "Show done"}
                </Button>
                {showDone && <TaskList tasks={finished} onOpen={show} />}
              </>
            )}
          </div>
        )}
      </div>
      <Sheet open={!!tasks.data?.some((t) => t.id === openId)} onOpenChange={(o) => !o && show(null)}>
        <SheetContent className="w-full gap-0 sm:max-w-md">{openId && <TaskPanel id={openId} onRemoved={() => show(null)} />}</SheetContent>
      </Sheet>
    </div>
  );
}

// What's inside a task's panel, for a sheet of its own or another panel that shows it in place (a client's), with a
// way back to that one.
export function TaskPanel({ id, onRemoved, back }: { id: string; onRemoved: () => void; back?: { label: string; onClick: () => void } }) {
  const t = useTasks().data?.find((x) => x.id === id);
  const { update, start, remove, done, people, clients } = useTaskActions(onRemoved);
  const [dialog, confirm] = useConfirm();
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
      {t && (
        <TaskDetails
          key={t.id}
          t={t}
          people={people}
          clients={(clients.data ?? []).map((c) => ({ value: c.slug, label: c.name }))}
          onChange={(body) => update.mutate({ id: t.id, ...body })}
          onRemove={() => confirm({ title: "Delete this task?", description: <>&ldquo;{t.title}&rdquo; will be deleted for everyone.</>, onConfirm: () => remove.mutate(t.id) })}
          onStart={() => start.mutate(t.id)}
          starting={start.isPending}
          onDone={() => {
            done(t);
            // nothing left to do here, so the panel closes
            if (isOpen(t)) onRemoved();
          }}
        />
      )}
      {t && <PageAsk sheet open={{ kind: "task", title: t.title, ref: t.id }} />}
      {dialog}
    </>
  );
}

// The add box: type what's to be done, Enter. Who and when show once there is something to add (else Emplio, now).
function QuickAdd({ people, onAdded }: { people: People; onAdded: (t: Task) => void }) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState("");
  const [who, setWho] = useState(AI);
  const [due, setDue] = useState("");
  const add = useMutation({
    mutationFn: (body: TaskInput) => api<Task>("/tasks", body),
    onSuccess: (task) => {
      setTitle("");
      setDue("");
      onAdded(task);
      queryClient.setQueryData<Task[]>(tasksQueryKey, (old) => [...(old ?? []), task]);
      void queryClient.invalidateQueries({ queryKey: tasksQueryKey });
    },
  });
  return (
    <form
      className="grid gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (title.trim()) add.mutate({ title, assigneeId: who === AI ? null : who, dueAt: due || null });
      }}
    >
      <div className="relative">
        <PlusIcon className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-muted-foreground" />
        <Input aria-label="Add a task" placeholder="Add a task" value={title} onChange={(e) => setTitle(e.target.value)} className="h-12 rounded-full bg-card pl-11 text-base md:text-base" />
      </div>
      {!!title.trim() && (
        <div className="flex flex-wrap gap-2">
          <WhoSelect people={people} value={who} onChange={setWho} className="min-w-0 flex-1" />
          <DatePicker label="When" value={due} onChange={setDue} className="min-w-0 flex-1" />
          <Button type="submit" className="h-11 px-6 max-sm:w-full" disabled={add.isPending}>
            Add
          </Button>
        </div>
      )}
      {add.error && <p className="text-sm text-destructive">{add.error.message}</p>}
    </form>
  );
}

function WhoSelect({ people, value, onChange, className }: { people: People; value: string; onChange: (v: string) => void; className?: string }) {
  return (
    <Select items={people} value={value} onValueChange={(v) => v && onChange(v)}>
      <SelectTrigger aria-label="Who does it" className={cn("h-11!", className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {people.map((p) => (
          <SelectItem key={p.value} value={p.value}>
            {p.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

// One task, everything about it editable; text saves when you leave it.
function TaskDetails({ t, people, clients, onChange, onRemove, onStart, starting, onDone }: { t: Task; people: People; clients: People; onChange: (body: TaskInput) => void; onRemove: () => void; onStart: () => void; starting: boolean; onDone: () => void }) {
  const [title, setTitle] = useState(t.title);
  const [notes, setNotes] = useState(t.notes ?? "");
  return (
    <>
      <SheetHeader className="gap-1 border-b pr-12">
        <SheetTitle className="sr-only">Task</SheetTitle>
        <textarea
          aria-label="Title"
          value={title}
          rows={1}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => title.trim() && title.trim() !== t.title && onChange({ title })}
          onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), e.currentTarget.blur())}
          className="field-sizing-content resize-none bg-transparent font-heading text-lg font-semibold outline-none"
        />
        <SheetDescription>
          {t.requesterName ? `Asked by ${t.requesterName}` : "Added"} on {new Date(t.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
        </SheetDescription>
      </SheetHeader>
      <div className="grid flex-1 content-start gap-4 overflow-y-auto p-4">
        {t.running && (
          <p className="flex items-center gap-2 text-sm text-primary">
            <Spinner className="size-4" /> Emplio is working on this now.
          </p>
        )}
        {t.summary && !t.assigneeId && <p className="text-sm whitespace-pre-line text-muted-foreground">{t.summary}</p>}
        <div className="grid gap-2">
          <Label>Who</Label>
          <WhoSelect people={people} value={t.assigneeId ?? AI} onChange={(v) => onChange({ assigneeId: v === AI ? null : v })} className="w-full" />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="task-due">When</Label>
          <DatePicker id="task-due" label="When" value={dateOf(t.dueAt)} onChange={(v) => onChange({ dueAt: v || null })} className="w-full" />
        </div>
        {clients.length > 0 && (
          <div className="grid gap-2">
            <Label>Client</Label>
            <ClientPicker items={[{ value: "none", label: "No client" }, ...clients]} value={t.client ?? "none"} onChange={(v) => onChange({ client: v === "none" ? null : v })} className="h-11 w-full" />
          </div>
        )}
        <div className="grid gap-2">
          <Label htmlFor="task-notes">Notes</Label>
          <Textarea id="task-notes" value={notes} onChange={(e) => setNotes(e.target.value)} onBlur={() => notes !== (t.notes ?? "") && onChange({ notes: notes || null })} className="min-h-24" />
        </div>
        <PrivateSwitch on={t.private} what="Only owners, admins, who does it and who asked see this task." onChange={(on) => onChange({ private: on })} />
      </div>
      <SheetFooter className="flex-row items-center border-t">
        <Button variant="ghost" size="icon" className="size-10 text-muted-foreground hover:text-destructive" aria-label="Delete" onClick={onRemove}>
          <Trash2Icon />
        </Button>
        <span className="flex-1" />
        {t.workConversationId && (t.assigneeId || t.status !== "todo") && (
          <Button variant="outline" className="h-10" nativeButton={false} render={<Link href={`/chat/${t.workConversationId}`} />}>
            <MessageSquareIcon />
            Open chat
          </Button>
        )}
        {!t.assigneeId && t.status === "todo" && !t.running && (
          <Button variant="outline" className="h-10" onClick={onStart} disabled={starting}>
            <PlayIcon />
            Start
          </Button>
        )}
        <Button className="h-10" onClick={onDone}>
          <CheckIcon />
          {isOpen(t) ? "Mark done" : "Not done"}
        </Button>
      </SheetFooter>
    </>
  );
}
