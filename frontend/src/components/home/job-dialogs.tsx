"use client";

import type { Automation, JobInput, JobStart, SavedJob } from "@emplio/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PaperclipIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { AttachmentTray, useAttachments } from "@/components/chat/attachments";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { api, automationsQueryKey, tasksQueryKey, useAutomations, useClients } from "@/lib/api";
import { cn } from "@/lib/utils";

// Starting a job, and having it repeat: both in a dialog over the page they're on, which stays (backend saved-jobs.ts)

// who it's for: ticks, with a search box once the list is long
function ForWhom({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const [q, setQ] = useState("");
  const clients = (useClients().data ?? []).filter((c) => c.stageCategory !== "past");
  const words = q.toLowerCase().trim();
  const shown = clients.filter((c) => c.name.toLowerCase().includes(words));
  // the ticked ones first, so what's picked is seen without scrolling
  const [first] = useState(value);
  shown.sort((a, b) => Number(first.includes(b.slug)) - Number(first.includes(a.slug)));
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2 text-sm font-medium">For{value.length > 1 ? ` ${value.length} clients` : ""}</legend>
      {clients.length > 6 && <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a client" aria-label="Find a client" />}
      <div className="max-h-52 overflow-y-auto rounded-lg border">
        {shown.map((c) => (
          <Label key={c.slug} className="flex min-h-11 cursor-pointer items-center gap-3 border-b px-3 font-normal last:border-b-0 hover:bg-muted/50">
            <Checkbox checked={value.includes(c.slug)} onCheckedChange={(on) => onChange(on ? [...value, c.slug] : value.filter((s) => s !== c.slug))} />
            <span className="truncate">{c.name}</span>
          </Label>
        ))}
        {!shown.length && <p className="px-3 py-3 text-sm text-muted-foreground">No client matches.</p>}
      </div>
    </fieldset>
  );
}

function Field({ input, value, onChange }: { input: JobInput; value: string; onChange: (v: string) => void }) {
  const id = `fill-${input.label}`;
  const picked = value ? value.split(", ") : [];
  const options = input.kind === "yesno" ? ["Yes", "No"] : input.options;
  if (input.kind === "choice" || input.kind === "several" || input.kind === "yesno")
    return (
      <fieldset>
        <legend className="mb-2 text-sm font-medium">{input.label}</legend>
        <div className="flex flex-wrap gap-2">
          {options.map((o) => {
            const on = picked.includes(o);
            return (
              <Button key={o} type="button" variant={on ? "default" : "outline"} aria-pressed={on} className="h-auto min-h-10 rounded-full px-4 whitespace-normal" onClick={() => onChange(input.kind === "several" ? (on ? picked.filter((p) => p !== o) : [...picked, o]).join(", ") : on ? "" : o)}>
                {o}
              </Button>
            );
          })}
        </div>
      </fieldset>
    );
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{input.label}</Label>
      {input.kind === "long" ? (
        <Textarea id={id} value={value} onChange={(e) => onChange(e.target.value)} className="min-h-20" />
      ) : (
        <Input id={id} type={input.kind === "date" ? "date" : "text"} inputMode={input.kind === "number" ? "decimal" : undefined} value={value} onChange={(e) => onChange(e.target.value)} className="h-11" />
      )}
    </div>
  );
}

export function StartJobDialog({ job, client, open, onOpenChange }: { job: SavedJob; client?: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    // a tap beside it doesn't throw away what was typed
    <Dialog open={open} onOpenChange={onOpenChange} disablePointerDismissal>
      <DialogContent className="flex max-h-[88dvh] flex-col gap-4 overflow-y-auto sm:max-w-lg">
        <DialogTitle className="pr-8 text-xl leading-snug">{job.name}</DialogTitle>
        <DialogDescription className="sr-only">{job.hint || "Start this job"}</DialogDescription>
        {open && <StartJob job={job} client={client} done={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function StartJob({ job, client, done }: { job: SavedJob; client?: string; done: () => void }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: clients } = useClients();
  const [who, setWho] = useState<string[]>(client ? [client] : []);
  const [name, setName] = useState("");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const files = useAttachments();
  const picker = useRef<HTMLInputElement>(null);
  const none = job.forClient && !!clients && !clients.length;
  // what differs from client to client can't be filled in once for several: Emplio asks in each one's chat
  const inputs = job.inputs.filter((i) => !(i.each && who.length > 1));
  const wants = inputs.filter((i) => i.kind === "file");
  const asksLater = job.inputs.length > inputs.length;
  const start = useMutation({
    mutationFn: () => {
      const body: JobStart = {
        clients: who,
        answers: [...(none && name.trim() ? [{ label: "Client", value: name.trim() }] : []), ...inputs.flatMap((i) => (answers[i.label]?.trim() ? [{ label: i.label, value: answers[i.label]!.trim() }] : []))],
        files: files.items.flatMap((a) => (a.part ? [{ url: a.part.url, mediaType: a.part.mediaType, filename: a.part.filename ?? a.name }] : [])),
        note,
      };
      return api<{ tasks: { id: string; chatId: string | null }[] }>(`/saved-jobs/${encodeURIComponent(job.key)}/start`, body);
    },
    onSuccess: ({ tasks }) => {
      void queryClient.invalidateQueries({ queryKey: tasksQueryKey });
      done();
      toast(tasks.length > 1 ? `${job.name}: ${tasks.length} running` : `${job.name} is running`, {
        action: { label: "Open", onClick: () => router.push(tasks.length === 1 && tasks[0]!.chatId ? `/chat/${tasks[0]!.chatId}` : "/home?tab=doing") },
      });
    },
  });
  const ready = !files.uploading && (!job.forClient || who.length > 0 || none);
  return (
    <form
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && !start.isPending) start.mutate();
      }}
    >
      {job.forClient &&
        (none ? (
          <div className="grid gap-2">
            <Label htmlFor="new-client">Which client?</Label>
            <Input id="new-client" value={name} onChange={(e) => setName(e.target.value)} className="h-11" />
          </div>
        ) : (
          <ForWhom value={who} onChange={setWho} />
        ))}
      {inputs.filter((i) => i.kind !== "file").map((i) => (
        <Field key={i.label} input={i} value={answers[i.label] ?? ""} onChange={(v) => setAnswers((a) => ({ ...a, [i.label]: v }))} />
      ))}
      <div className="grid gap-2">
        <Label htmlFor="note">
          Anything else? <span className="font-normal text-muted-foreground">Not needed</span>
        </Label>
        <Textarea id="note" value={note} onChange={(e) => setNote(e.target.value)} className="min-h-16" />
      </div>
      <div className="grid gap-2">
        {files.items.length > 0 && <AttachmentTray items={files.items} onRemove={files.remove} onRetry={files.retry} />}
        <input ref={picker} type="file" multiple className="hidden" onChange={(e) => (files.add([...(e.currentTarget.files ?? [])]), (e.currentTarget.value = ""))} />
        <Button type="button" variant="outline" className="h-11 justify-start" onClick={() => picker.current?.click()}>
          <PaperclipIcon />
          <span className="truncate">{wants.length ? wants.map((w) => w.label).join(", ") : "Add a file"}</span>
        </Button>
      </div>
      {asksLater && <p className="text-sm text-muted-foreground">Emplio asks for the rest, client by client.</p>}
      {start.error && <p className="text-sm text-destructive">{start.error.message}</p>}
      <div className="grid gap-2">
        <Button type="submit" size="lg" className="h-12 text-base" disabled={!ready || start.isPending}>
          {start.isPending ? <Spinner /> : who.length > 1 ? `Start for ${who.length} clients` : "Start"}
        </Button>
        <Button variant="link" className="text-muted-foreground" nativeButton={false} render={<Link href={`/jobs/${encodeURIComponent(job.key)}`} />}>
          How Emplio does this
        </Button>
      </div>
    </form>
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
  const [every, setEvery] = useState(was?.every ?? "week");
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
      {job.forClient && (
        <>
          <Label className="flex min-h-11 items-center gap-3 font-normal">
            <Checkbox checked={everyone} onCheckedChange={(v) => setEveryone(!!v)} />
            For every client
          </Label>
          {!everyone && <ForWhom value={who} onChange={setWho} />}
        </>
      )}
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
