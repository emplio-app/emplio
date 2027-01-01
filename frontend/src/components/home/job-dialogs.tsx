"use client";

import type { Automation, Client, JobInput, JobStart, SavedJob, Task } from "@emplio/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronDownIcon, PaperclipIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { AttachmentTray, useAttachments } from "@/components/chat/attachments";
import { Field, isNone } from "@/components/home/field";
import { Heading, many, Search, TextButton } from "@/components/home/rows";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { api, automationsQueryKey, clientsQueryKey, tasksQueryKey, useAutomations, useClients, useMe, useTasks } from "@/lib/api";
import { batchHref, batchOf } from "@/lib/recent";
import { cn } from "@/lib/utils";

// Starting a job, and having it repeat: both in a dialog over the page they're on, which stays (backend saved-jobs.ts)

// Which clients it can't be started for now, and why: one is running, or this month's is done (the monthly ones)
export function useTaken(job: SavedJob) {
  const month = new Date().toISOString().slice(0, 7);
  const taken = new Map<string, "Already running" | "Done for this month">();
  for (const t of useTasks().data ?? []) {
    if (t.job !== job.key || !t.client || t.assigneeId) continue;
    if (["todo", "doing", "waiting", "review"].includes(t.status)) taken.set(t.client, "Already running");
    else if (job.dueOn && t.status === "done" && (t.doneAt ?? t.updatedAt).startsWith(month) && !taken.has(t.client)) taken.set(t.client, "Done for this month");
  }
  return taken;
}
const useCurrentClients = () => {
  const { data } = useClients();
  return data?.filter((c) => c.stageCategory !== "past");
};
const matching = (clients: Client[], q: string) => clients.filter((c) => c.name.toLowerCase().includes(q.trim().toLowerCase()));

// Nobody by the name they typed: a tap adds that client and ticks it
function AddClient({ name, onAdded }: { name: string; onAdded: (slug: string) => void }) {
  const queryClient = useQueryClient();
  const add = useMutation({
    mutationFn: () => api<Client>("/clients", { name }),
    onSuccess: async (client) => {
      await queryClient.invalidateQueries({ queryKey: clientsQueryKey });
      onAdded(client.slug);
    },
  });
  return (
    <div className="py-2">
      <Button type="button" variant="secondary" className="h-14 w-full justify-start gap-3 px-4 text-lg font-semibold" disabled={add.isPending} onClick={() => add.mutate()}>
        {add.isPending ? <Spinner className="size-5" /> : <PlusIcon className="size-5" />}
        <span className="min-w-0 truncate">Add {name}</span>
      </Button>
      {add.error && <p className="pt-2 text-destructive">{add.error.message}</p>}
    </div>
  );
}

// Clients to tick, any number of them. every: all of them, and each new one too
function ClientTicks({ on, onChange, every, onEvery }: { on: string[]; onChange: (slugs: string[]) => void; every: boolean; onEvery: (all: boolean) => void }) {
  const [q, setQ] = useState("");
  const clients = useCurrentClients() ?? [];
  const shown = matching(clients, q);
  const all = shown.length > 0 && shown.every((c) => on.includes(c.slug));
  return (
    <div>
      <label className="mb-3 flex min-h-14 cursor-pointer items-center gap-4 rounded-2xl border bg-card px-4 py-2 text-lg font-medium">
        <Checkbox className="size-6" checked={every} onCheckedChange={(v) => onEvery(!!v)} />
        All clients, new ones too
      </label>
      {!every && (
        <>
          <Search label="Search or add clients" value={q} onChange={setQ} />
          <div className="mt-1 flex min-h-11 items-center justify-between gap-3">
            <span className="text-muted-foreground" role="status">
              {on.length ? `${on.length} of ${clients.length} ticked` : "None ticked yet"}
            </span>
            {shown.length > 1 && (
              <TextButton type="button" className="mt-0 -mr-3 text-base" onClick={() => onChange(all ? on.filter((s) => !shown.some((c) => c.slug === s)) : [...new Set([...on, ...shown.map((c) => c.slug)])])}>
                {all ? "Clear all" : `Select all ${shown.length}`}
              </TextButton>
            )}
          </div>
          <ul className="divide-y rounded-2xl border bg-card px-4 empty:hidden">
            {shown.map((c) => (
              <li key={c.slug}>
                <label className="flex min-h-14 cursor-pointer items-center gap-4 py-2 text-lg font-medium">
                  <Checkbox className="size-6" checked={on.includes(c.slug)} onCheckedChange={(v) => onChange(v ? [...on, c.slug] : on.filter((s) => s !== c.slug))} />
                  <span className="min-w-0 truncate">{c.name}</span>
                </label>
              </li>
            ))}
          </ul>
          {!shown.length && q.trim() && <AddClient key={q} name={q.trim()} onAdded={(slug) => (onChange([...on, slug]), setQ(""))} />}
        </>
      )}
    </div>
  );
}

export function StartJobDialog({ job, client, open, onOpenChange }: { job: SavedJob; client?: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  // kept here, not in the form: a tap beside the dialog closes it, and what was typed is there when it's opened again
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const started = () => (setAnswers({}), setNote(""), onOpenChange(false));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88dvh] flex-col gap-3 overflow-y-auto bg-background px-5 pt-5 pb-0 text-base sm:max-w-lg">
        <DialogTitle className="pr-10 text-2xl leading-7 font-bold break-words">{job.name}</DialogTitle>
        <DialogDescription className="sr-only">{job.hint || "Start this job"}</DialogDescription>
        <Link href={`/jobs/${encodeURIComponent(job.key)}`} className="-my-1.5 flex h-11 items-center self-start font-semibold text-primary">
          How Emplio does this
        </Link>
        {open && <StartJob job={job} client={client} answers={answers} setAnswers={setAnswers} note={note} setNote={setNote} done={started} />}
      </DialogContent>
    </Dialog>
  );
}

// over the room a phone's sheet keeps at its end (globals.css), so nothing shows below it
const FOOT = "sticky bottom-0 bg-background pt-3 pb-4 max-md:-bottom-[max(1rem,var(--safe-bottom))] max-md:-mb-[max(1rem,var(--safe-bottom))] max-md:pb-[max(1rem,var(--safe-bottom))]";
// what unfolds comes into view: the dialog stays at its end while it slides open (200ms, collapsible.tsx)
const toEnd = (form: HTMLElement | null) => {
  const box = form?.closest('[data-slot="dialog-content"]');
  const until = performance.now() + 300;
  const step = () => {
    box?.scrollTo({ top: box.scrollHeight });
    if (performance.now() < until) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
};
// the business itself, among the clients picked
const OWN = "*own";
const forWhom = (on: string[]) => {
  const n = on.filter((s) => s !== OWN).length;
  return [n < on.length && "your firm", n > 0 && many(n, "client")].filter(Boolean).join(" and ");
};
// Pick the clients, then fill in what's known. client: the one they came from
type Typed = { answers: Record<string, string>; setAnswers: React.Dispatch<React.SetStateAction<Record<string, string>>>; note: string; setNote: (note: string) => void };
function StartJob({ job, client, answers, setAnswers, note, setNote, done }: { job: SavedJob; client?: string; done: () => void } & Typed) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const clients = useCurrentClients();
  const taken = useTaken(job);
  const firm = useMe().data?.workspaces[0]?.name ?? "Your firm";
  const [on, setOn] = useState<string[]>(client ? [client] : []);
  // a note left from before is shown, never sent unseen
  const [noted] = useState(!!note.trim());
  // straight to filling in when there's nobody to pick
  const [filling, setFilling] = useState(!job.forClient || !!client || noted);
  const [q, setQ] = useState("");
  const files = useAttachments();
  const picker = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  // what differs from client to client can't be filled in once for several: Emplio asks in each one's chat
  const inputs = job.inputs.filter((i) => !(i.each && on.length > 1));
  const wants = inputs.filter((i) => i.kind === "file");
  // a note and files are folded away under Add more, unless there's nothing else to fill in. A file the job needs always shows
  const bare = !inputs.length;
  const start = useMutation({
    mutationFn: () => {
      const body: JobStart = {
        clients: on.filter((s) => s !== OWN),
        own: on.includes(OWN),
        answers: inputs.flatMap((i) => (answers[i.label]?.trim() ? [{ label: i.label, value: answers[i.label]!.trim().replaceAll("\n", i.kind === "several" ? ", " : "\n") }] : [])),
        files: files.items.flatMap((a) => (a.part ? [{ url: a.part.url, mediaType: a.part.mediaType, filename: a.part.filename ?? a.name }] : [])),
        note,
      };
      return api<{ tasks: { id: string; chatId: string | null }[] }>(`/saved-jobs/${encodeURIComponent(job.key)}/start`, body);
    },
    onSuccess: ({ tasks }) => {
      void queryClient.invalidateQueries({ queryKey: tasksQueryKey });
      done();
      // it works in the background and they stay where they are; Home lists it. Opened only when they ask to see it
      const open = () => {
        if (tasks.length === 1) return router.push(tasks[0]!.chatId ? `/chat/${tasks[0]!.chatId}` : "/home");
        const of = queryClient.getQueryData<Task[]>(tasksQueryKey)?.find((t) => t.client && tasks.some((x) => x.id === t.id));
        router.push(of ? batchHref(batchOf(of)) : "/home");
      };
      toast(on.length > 1 ? `Started for ${forWhom(on)}` : "Started", { description: job.name, duration: 8000, action: { label: "Open", onClick: open } });
    },
  });
  const problem = start.error && <p className="pb-2 text-destructive">{start.error.message}</p>;
  if (job.forClient && !clients) return <Skeleton className="mb-5 h-40" />;

  if (filling) {
    const ready = !files.uploading && !start.isPending;
    const field = (i: JobInput) => <Field key={i.label} input={i} value={answers[i.label] ?? ""} onChange={(v) => setAnswers((a) => ({ ...a, [i.label]: v }))} />;
    const noteField = <Field input={{ label: "Anything else", kind: "long", options: [] }} value={note} onChange={setNote} />;
    const filesField = (
    <div className="flex flex-col gap-1.5">
      <span className="font-medium">{wants.length ? wants.map((w) => w.label).join(", ") : "Files"}</span>
      {files.items.length > 0 && <AttachmentTray items={files.items} onRemove={files.remove} onRetry={files.retry} />}
      <input ref={picker} type="file" multiple hidden onChange={(e) => (files.add([...(e.currentTarget.files ?? [])]), (e.currentTarget.value = ""))} />
      <Button
        type="button"
        variant="outline"
        className="h-12 justify-start border-dashed border-input bg-card px-3.5 text-lg font-normal text-muted-foreground"
        onClick={() => picker.current?.click()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          files.add([...e.dataTransfer.files]);
        }}
      >
        <PaperclipIcon className="size-5" /> {files.items.length ? "Add another" : "Choose a file"}
      </Button>
    </div>
    );
    return (
      <form
        ref={form}
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) start.mutate();
        }}
      >
        <p className="text-lg text-muted-foreground">{job.inputs.length ? "All optional. Emplio asks for what it needs." : "Tell Emplio anything it should know."}</p>
        {on.length === 1 && <p className="truncate text-lg font-semibold">For {on[0] === OWN ? firm : clients?.find((c) => c.slug === on[0])?.name}</p>}
        {inputs.filter((i) => i.kind !== "file" && !isNone(i)).map(field)}
        {wants.length > 0 && filesField}
        {/* instead of the file, so it's under it */}
        {inputs.filter(isNone).map(field)}
        {bare ? (
          <>
            {noteField}
            {filesField}
          </>
        ) : (
          <Collapsible className="-mt-2" defaultOpen={noted} onOpenChange={(o) => o && toEnd(form.current)}>
            <CollapsibleTrigger className="group flex h-12 w-full cursor-pointer items-center justify-between text-left font-medium text-muted-foreground">
              Add more
              <ChevronDownIcon className="size-5 transition-transform group-data-panel-open:rotate-180" />
            </CollapsibleTrigger>
            <CollapsibleContent className="flex flex-col gap-5 pt-1">
              {noteField}
              {!wants.length && filesField}
            </CollapsibleContent>
          </Collapsible>
        )}
        <div className={FOOT}>
          {problem}
          <div className="flex gap-2">
            {job.forClient && (
              <Button type="button" variant="secondary" className="h-14 px-5 text-lg" onClick={() => setFilling(false)}>
                Clients
              </Button>
            )}
            <Button type="submit" className="h-14 flex-1 text-lg font-semibold" disabled={!ready}>
              {start.isPending || files.uploading ? <Spinner className="size-6" /> : on.length ? `Start for ${forWhom(on)}` : "Start"}
            </Button>
          </div>
        </div>
      </form>
    );
  }

  const shown = matching(clients ?? [], q);
  const free = shown.filter((c) => !taken.has(c.slug));
  const not = shown.filter((c) => taken.has(c.slug));
  const all = free.length > 0 && free.every((c) => on.includes(c.slug));
  const own = firm.toLowerCase().includes(q.trim().toLowerCase());
  return (
    <>
      <Search label="Search or add clients" value={q} onChange={setQ} />
      {free.length > 1 && (
        <TextButton onClick={() => setOn(all ? on.filter((s) => !free.some((c) => c.slug === s)) : [...new Set([...on, ...free.map((c) => c.slug)])])}>{all ? "Clear all" : `Select all ${free.length}`}</TextButton>
      )}
      <ul>
        {own && (
          <li className="border-b">
            <label className="flex min-h-16 cursor-pointer items-center gap-4 py-2 text-lg font-semibold">
              <Checkbox className="size-6" checked={on.includes(OWN)} onCheckedChange={(v) => setOn(v ? [OWN, ...on] : on.filter((s) => s !== OWN))} />
              <span className="min-w-0">
                <span className="block truncate">{firm}</span>
                <span className="block text-base font-normal text-muted-foreground">Your own firm</span>
              </span>
            </label>
          </li>
        )}
        {free.map((c) => (
          <li key={c.slug} className="border-b">
            <label className="flex min-h-16 cursor-pointer items-center gap-4 py-2 text-lg font-semibold">
              <Checkbox className="size-6" checked={on.includes(c.slug)} onCheckedChange={(v) => setOn(v ? [...on, c.slug] : on.filter((s) => s !== c.slug))} />
              <span className="min-w-0 truncate">{c.name}</span>
            </label>
          </li>
        ))}
      </ul>
      {!shown.length && !own && q.trim() && <AddClient key={q} name={q.trim()} onAdded={(slug) => (setOn([...on, slug]), setQ(""))} />}
      {not.length > 0 && <Heading>Not now</Heading>}
      {not.map((c) => (
        <div key={c.slug} className="flex items-center gap-3 border-b py-3">
          <div className="min-w-0 flex-1">
            <p className="truncate text-lg font-semibold">{c.name}</p>
            <p className="text-muted-foreground">{taken.get(c.slug)}</p>
          </div>
          {taken.get(c.slug) !== "Already running" && (
            <Button variant="secondary" className="h-11 px-4 text-base font-semibold" aria-label={`Do it again: ${c.name}`} onClick={() => (setOn([c.slug]), setFilling(true))}>
              Do it again
            </Button>
          )}
        </div>
      ))}
      <div className={cn(FOOT, "mt-4")}>
        {problem}
        <Button className="h-14 w-full text-lg font-semibold" variant={on.length ? "default" : "secondary"} disabled={start.isPending} onClick={() => (job.inputs.length || !on.length ? setFilling(true) : start.mutate())}>
          {start.isPending ? <Spinner className="size-6" /> : on.length ? (job.inputs.length ? `Next, for ${forWhom(on)}` : `Start for ${forWhom(on)}`) : "Skip"}
        </Button>
        {!job.inputs.length && on.length > 0 && (
          <Button variant="ghost" className="mt-1 h-12 w-full text-base text-muted-foreground" onClick={() => setFilling(true)}>
            Add a note or a file first
          </Button>
        )}
      </div>
    </>
  );
}

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const EVERY = [
  { value: "week", label: "Every week" },
  { value: "month", label: "Every month" },
];
// "0 10 * * 1,3" back to what the dialog shows; null: something only the chat set up, like every two hours
function read(cron: string | null | undefined) {
  const m = /^(\d+) (\d+) (\*|\d+) \* ([\d,*-]+)$/.exec(cron ?? "");
  if (!m) return null;
  const range = m[4] === "1-5" ? "1,2,3,4,5" : m[4] === "*" ? "1,2,3,4,5,6,0" : m[4]!;
  if (range.includes("-")) return null;
  return { every: m[3] === "*" ? "week" : "month", days: range.split(",").map((d) => (Number(d) + 6) % 7), on: m[3] === "*" ? "1" : m[3]!, time: `${m[2]!.padStart(2, "0")}:${m[1]!.padStart(2, "0")}` };
}
const nameOf = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "job";

// A job that starts by itself: an automation underneath, run as whoever set it (backend automations.ts job:)
export function RepeatDialog({ job, client, open, onOpenChange }: { job: SavedJob; client?: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { data } = useAutomations();
  const { data: clients } = useClients();
  const now = data?.find((a) => a.job === job.key);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88dvh] flex-col gap-4 overflow-y-auto sm:max-w-md">
        <DialogTitle className="pr-8 text-xl leading-snug">Repeat</DialogTitle>
        <DialogDescription>{job.name}</DialogDescription>
        {open && data && clients && <Repeat job={job} now={now} taken={data.map((a) => a.name)} client={client} done={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function Repeat({ job, now, taken, client, done }: { job: SavedJob; now?: Automation; taken: string[]; client?: string; done: () => void }) {
  const queryClient = useQueryClient();
  const was = read(now?.schedule);
  const [every, setEvery] = useState(was?.every ?? (job.dueOn ? "month" : "week"));
  const [days, setDays] = useState<number[]>(was?.days ?? [0]);
  const [on, setOn] = useState(was?.on ?? "1");
  const [time, setTime] = useState(was?.time ?? "10:00");
  const [everyone, setEveryone] = useState(now ? !!now.clients?.includes("*") : !client);
  const { data: clients } = useClients();
  // an automation lists its clients by name
  const [who, setWho] = useState<string[]>(now?.clients ? (clients ?? []).filter((c) => now.clients!.includes(c.name) || now.clients!.includes(c.slug)).map((c) => c.slug) : client ? [client] : []);
  const finish = async () => {
    await queryClient.invalidateQueries({ queryKey: automationsQueryKey });
    done();
  };
  const save = useMutation({
    mutationFn: () => {
      const [h, m] = time.split(":").map(Number);
      const cron = every === "week" ? `${m} ${h} * * ${days.map((d) => (d + 1) % 7).sort().join(",")}` : `${m} ${h} ${on} * *`;
      let name = now?.name ?? nameOf(job.name);
      for (let n = 2; !now && taken.includes(name); n++) name = `${nameOf(job.name)}-${n}`;
      const text = ["---", "when: schedule", `schedule: "${cron}"`, ...(job.forClient ? [`clients: ${everyone ? "all" : JSON.stringify(who)}`] : []), `job: ${JSON.stringify(job.key)}`, "enabled: true", "---", job.name].join("\n");
      return api(`/automations/${name}`, { text }, "PUT");
    },
    onSuccess: () => (toast(`${job.name} repeats by itself now`), finish()),
  });
  const stop = useMutation({ mutationFn: () => api(`/automations/${now!.name}`, undefined, "DELETE"), onSuccess: () => (toast("It won't repeat any more"), finish()) });
  const ready = !!time && (every === "month" || days.length > 0) && (!job.forClient || everyone || who.length > 0);
  const error = save.error ?? stop.error;
  return (
    <div className="grid gap-5">
      <Select items={EVERY} value={every} onValueChange={(v) => v && setEvery(v)}>
        <SelectTrigger aria-label="How often" className="h-11! w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {EVERY.map((e) => (
            <SelectItem key={e.value} value={e.value}>
              {e.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {every === "week" ? (
        <div className="grid grid-cols-7 gap-1.5" role="group" aria-label="Which days">
          {DAYS.map((d, i) => (
            <Button key={d} type="button" variant={days.includes(i) ? "default" : "outline"} aria-pressed={days.includes(i)} className="h-11 px-0" onClick={() => setDays((x) => (x.includes(i) ? x.filter((y) => y !== i) : [...x, i]))}>
              {d}
            </Button>
          ))}
        </div>
      ) : (
        <div className="grid gap-2">
          <Label htmlFor="on">Day of the month</Label>
          <Input id="on" type="number" min={1} max={28} value={on} onChange={(e) => setOn(String(Math.min(28, Math.max(1, Number(e.target.value) || 1))))} className="h-11" />
        </div>
      )}
      <div className="grid gap-2">
        <Label htmlFor="at">Time</Label>
        <Input id="at" type="time" value={time} onChange={(e) => setTime(e.target.value)} className="h-11" />
      </div>
      {job.forClient && <ClientTicks on={who} onChange={setWho} every={everyone} onEvery={setEveryone} />}
      {now && !was && <p className="text-sm text-muted-foreground">It has its own times, set in a chat. Saving here replaces them.</p>}
      {error && <p className="text-sm text-destructive">{error.message}</p>}
      <div className="grid gap-2">
        <Button size="lg" className="h-12 text-base" disabled={!ready || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? <Spinner /> : "Save"}
        </Button>
        {now && (
          <Button variant="ghost" className={cn("text-muted-foreground")} disabled={stop.isPending} onClick={() => stop.mutate()}>
            Stop repeating
          </Button>
        )}
      </div>
    </div>
  );
}
