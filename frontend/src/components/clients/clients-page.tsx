"use client";

import type { Client, ClientInput, ClientPage as ClientPageData, MadeFile, Note } from "@emplio/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArchiveIcon, ArchiveRestoreIcon, KeyRoundIcon, MoreHorizontalIcon, PencilIcon, Trash2Icon, XIcon } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useAskOpen } from "@/components/chat/composer";
import { JobRow } from "@/components/home/home-page";
import { SaveLoginDialog, loginsQueryKey, useLogins } from "@/components/logins/save-login";
import { FileTypeIcon } from "@/components/files/file-viewer";
import { TaskList, TaskPanel } from "@/components/tasks/tasks-page";
import { useConfirm } from "@/components/confirm";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api, matchIn, recordsQueryKey, useArchivedClients, useClientPage, useClients, useSaveRecord, useSavedJobs, useTasks } from "@/lib/api";
import { useNeeds } from "@/lib/needs";
import { AddPerson, ContactSheet, PersonRow } from "./contacts";
import { Facts, HandlerPicker, MatchNote, Named, notesFile, PrivateSwitch, useRole, useTeam } from "./parts";

const ROW = "flex min-h-16 items-center gap-3 border-b py-2.5 last:border-b-0";
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

export function ClientsPage() {
  const clients = useClients();
  const archived = useArchivedClients(true).data ?? [];
  const tasks = useTasks().data ?? [];
  const needs = useNeeds();
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [old, setOld] = useState(false);
  const router = useRouter();
  // an old /clients?client=northwind link: their page
  const asked = useSearchParams().get("client");
  useEffect(() => void (asked && router.replace(`/clients/${asked}`)), [asked, router]);

  const all = clients.data ?? [];
  const now = all.filter((c) => c.stageCategory !== "past");
  const past = [...all.filter((c) => c.stageCategory === "past"), ...archived];
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  // typed: found among the old ones too
  const shown = words.length ? [...now, ...past].filter((c) => words.every((w) => [c.name, ...c.details.map((d) => d.value)].join(" ").toLowerCase().includes(w))) : now;
  const about = (c: Client) => {
    const waiting = needs.tasks.filter((t) => t.client === c.slug).length;
    const running = tasks.filter((t) => t.client === c.slug && !t.assigneeId && t.status === "doing").length;
    if (waiting) return <span className="text-warning">{waiting} needs you</span>;
    if (running) return <span className="text-primary">{many(running, "job")} running</span>;
    return c.openTasks ? many(c.openTasks, "task") : c.handlers.map((h) => h.name).join(", ") || "Nothing open";
  };
  const row = (c: Client) => (
    <Link key={c.id} href={`/clients/${c.slug}`} className="block border-b py-2.5 last:border-b-0">
      <span className="block truncate font-medium">
        <Named name={c.name} />
      </span>
      <span className="block truncate text-sm text-muted-foreground">{past.includes(c) ? "Past" : about(c)}</span>
    </Link>
  );
  return (
    <div className="under-tabs relative min-h-0 flex-1 overflow-y-auto">
      <SidebarTrigger className="absolute top-3 left-3" />
      <div className="mx-auto grid w-full max-w-3xl grid-cols-[minmax(0,1fr)] gap-4 px-4 pt-4 pb-4 md:pt-14">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold">Clients</h1>
          {!adding && (
            <Button variant="outline" className="h-10 px-4" onClick={() => setAdding(true)}>
              Add
            </Button>
          )}
        </div>
        {adding && <AddClient onDone={() => setAdding(false)} />}
        {all.length > 12 && <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a client" aria-label="Find a client" className="h-11" />}
        {clients.isPending ? (
          <div className="grid gap-3">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : (
          <div>
            {shown.map(row)}
            {!shown.length && (
              <div className="grid gap-1 py-14 text-center">
                <p className="font-medium">{words.length ? "No client by that name" : "No clients yet"}</p>
                {!words.length && <p className="text-sm text-muted-foreground">Add one, or just mention them to Emplio.</p>}
              </div>
            )}
            {!words.length && (
              <div className="flex flex-wrap gap-x-2 pt-2">
                <Button variant="ghost" className="-ml-2.5 h-10 text-muted-foreground" nativeButton={false} render={<Link href="/contacts" />}>
                  Everyone&rsquo;s contacts
                </Button>
                {past.length > 0 && (
                  <Button variant="ghost" className="h-10 text-muted-foreground" onClick={() => setOld(!old)}>
                    {old ? "Hide past clients" : "Past clients"}
                  </Button>
                )}
              </div>
            )}
            {!words.length && old && past.map(row)}
          </div>
        )}
      </div>
    </div>
  );
}

function AddClient({ onDone }: { onDone: () => void }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const add = useSaveRecord((force: boolean) => api<Client>("/clients", { name, force }), { silent: true, done: (c) => router.push(`/clients/${c.slug}`) });
  const match = matchIn(add.error);
  return (
    <form
      className="grid gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) add.mutate(false);
      }}
    >
      <div className="flex gap-2">
        <Input autoFocus aria-label="Client's name" placeholder="Client's name" value={name} onChange={(e) => (setName(e.target.value), add.reset())} onKeyDown={(e) => e.key === "Escape" && onDone()} className="h-11" />
        <Button type="submit" className="h-11 px-5" disabled={!name.trim() || add.isPending}>
          Add
        </Button>
      </div>
      {match ? <MatchNote match={match} kind="client" href={`/clients/${match.slug}`} onForce={() => add.mutate(true)} /> : add.error && <p className="text-sm text-destructive">{add.error.message}</p>}
    </form>
  );
}

const pageKey = (slug: string) => [...recordsQueryKey, "client", slug];

// One client: the work for them, what's known about them, and their sign-ins
export function ClientPage({ slug }: { slug: string }) {
  const page = useClientPage(slug);
  const c = page.data?.client;
  useAskOpen(c && { kind: "client", title: c.name, ref: notesFile("clients", c) });
  return (
    <div className="under-tabs relative min-h-0 flex-1 overflow-y-auto">
      <SidebarTrigger className="absolute top-3 left-3" />
      <div className="mx-auto grid w-full max-w-3xl grid-cols-[minmax(0,1fr)] gap-4 px-4 pt-2 pb-4 md:pt-14">
        {page.data ? <ClientDetails key={page.data.client.slug} data={page.data} /> : page.isPending ? <Skeleton className="h-12 w-1/2" /> : <p className="text-sm text-muted-foreground">There&rsquo;s no client called &ldquo;{slug}&rdquo;.</p>}
      </div>
      <ContactSheet />
    </div>
  );
}

function ClientDetails({ data }: { data: ClientPageData }) {
  const c = data.client;
  const { admin, owner } = useRole();
  const router = useRouter();
  const qc = useQueryClient();
  const [dialog, confirm] = useConfirm();
  const [renaming, setRenaming] = useState(false);
  // the answer has the new updatedAt: kept at once, so a second change right after isn't refused as stale
  const keep = (out: Client) => qc.setQueryData<ClientPageData>(pageKey(c.slug), (old) => old && { ...old, client: out });
  const update = useSaveRecord((body: ClientInput) => api<Client>(`/clients/${c.slug}`, { ...body, updatedAt: c.updatedAt }, "PATCH"), { done: keep });
  const archive = useSaveRecord(() => api<Client>(`/clients/${c.slug}/archive`, { withWork: true }), { done: (out) => (keep(out), toast(`${c.name} is a past client now`)) });
  const restore = useSaveRecord(() => api<Client>(`/clients/${c.slug}/restore`, {}), { done: keep });
  const purge = useSaveRecord(() => api(`/clients/${c.slug}`, undefined, "DELETE"), { done: () => (toast(`Deleted ${c.name}`), router.replace("/clients")) });
  return (
    <>
      {dialog}
      <div className="flex items-center gap-2">
        {renaming ? (
          <Input
            autoFocus
            aria-label="Name"
            defaultValue={c.name}
            className="h-11 flex-1 text-lg font-semibold md:text-lg"
            onBlur={(e) => {
              const name = e.target.value.trim();
              if (name && name !== c.name) update.mutate({ name });
              setRenaming(false);
            }}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
        ) : (
          <h1 className="min-w-0 flex-1 text-2xl font-semibold">{c.name}</h1>
        )}
        {admin && (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="icon" className="-mr-2 size-10 text-muted-foreground" aria-label="Change this client" />}>
              <MoreHorizontalIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52" finalFocus={false}>
              <DropdownMenuItem onClick={() => setRenaming(true)}>
                <PencilIcon />
                Rename
              </DropdownMenuItem>
              {c.archivedAt ? (
                <DropdownMenuItem onClick={() => restore.mutate(undefined)}>
                  <ArchiveRestoreIcon />
                  Bring back
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem onClick={() => confirm({ title: `Stop working with ${c.name}?`, description: "They leave your list and Emplio stops treating them as a client. Everything is kept, and you can bring them back.", action: "Move to past", safe: true, onConfirm: () => archive.mutate(undefined) })}>
                  <ArchiveIcon />
                  Move to past clients
                </DropdownMenuItem>
              )}
              {owner && c.archivedAt && (
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => confirm({ title: `Delete ${c.name} for good?`, description: "Only for one added by mistake: this can't be undone. A client with contacts or tasks can't be deleted.", action: "Delete for good", onConfirm: () => purge.mutate(undefined) })}
                >
                  <Trash2Icon />
                  Delete for good
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {c.archivedAt && <p className="text-sm text-muted-foreground">A past client.</p>}
      <Tabs defaultValue="work" className="gap-4">
        <TabsList className="h-11 w-full">
          <TabsTrigger value="work">Work</TabsTrigger>
          <TabsTrigger value="about">About</TabsTrigger>
          <TabsTrigger value="signins">Sign-ins</TabsTrigger>
        </TabsList>
        <TabsContent value="work">
          <Work c={c} />
        </TabsContent>
        <TabsContent value="about">
          <About data={data} update={(body) => update.mutate(body)} />
        </TabsContent>
        <TabsContent value="signins">
          <SignIns c={c} />
        </TabsContent>
      </Tabs>
    </>
  );
}

const Part = ({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) => (
  <section className="grid gap-1">
    <div className="flex min-h-10 items-center justify-between gap-2">
      <h2 className="font-semibold">{title}</h2>
      {action}
    </div>
    {children}
  </section>
);
const Quiet = ({ children, onClick }: { children: React.ReactNode; onClick: () => void }) => (
  <Button variant="ghost" className="-mr-2.5 h-10 text-muted-foreground" onClick={onClick}>
    {children}
  </Button>
);

function Work({ c }: { c: Client }) {
  const [starting, setStarting] = useState(false);
  const [taskId, setTaskId] = useState<string | null>(null);
  const [shown, setShown] = useState(20);
  const jobs = useSavedJobs();
  const { data } = useTasks();
  const theirs = (data ?? []).filter((t) => t.client === c.slug);
  const open = theirs.filter((t) => ["todo", "doing", "waiting", "review"].includes(t.status)).sort((a, b) => (a.dueAt ?? "~").localeCompare(b.dueAt ?? "~"));
  const done = theirs.filter((t) => t.status === "done").sort((a, b) => (b.doneAt ?? b.updatedAt).localeCompare(a.doneAt ?? a.updatedAt));
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Button className="h-12 w-full text-base" variant={starting ? "outline" : "default"} onClick={() => setStarting(!starting)}>
        {starting ? "Close" : "Start a job"}
      </Button>
      {starting && (
        <div className="rounded-xl border px-4">
          {jobs.data?.map((j) => <JobRow key={j.key} job={j} client={c.slug} />)}
          {jobs.data?.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">No jobs yet. Say what you need on Home.</p>}
        </div>
      )}
      {!data ? (
        <Skeleton className="h-24" />
      ) : open.length ? (
        <TaskList tasks={open} client={false} onOpen={setTaskId} />
      ) : (
        <p className="py-6 text-center text-sm text-muted-foreground">Nothing open for {c.name}.</p>
      )}
      {done.length > 0 && (
        <Part title="Done">
          <TaskList tasks={done.slice(0, shown)} client={false} onOpen={setTaskId} />
          {done.length > shown && <Quiet onClick={() => setShown(shown + 30)}>Show older</Quiet>}
        </Part>
      )}
      <Sheet open={!!taskId} onOpenChange={(o) => !o && setTaskId(null)}>
        <SheetContent className="w-full gap-0 overflow-x-hidden sm:max-w-md">{taskId && <TaskPanel id={taskId} onRemoved={() => setTaskId(null)} />}</SheetContent>
      </Sheet>
    </div>
  );
}

function About({ data, update }: { data: ClientPageData; update: (body: ClientInput) => void }) {
  const c = data.client;
  const { admin } = useRole();
  const team = useTeam().data ?? [];
  const [picking, setPicking] = useState(false);
  const [adding, setAdding] = useState(false);
  const files = useQuery({ queryKey: ["made", "client", c.slug], queryFn: () => api<MadeFile[]>(`/made?client=${encodeURIComponent(c.slug)}`) });
  const [allFiles, setAllFiles] = useState(false);
  const shownFiles = allFiles ? files.data : files.data?.slice(0, 5);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <Tell client={c} placeholder="Tell Emplio something about them" />
      <Part title="Your team on this" action={admin && <Quiet onClick={() => setPicking(!picking)}>{picking ? "Done" : "Change"}</Quiet>}>
        {picking ? <HandlerPicker clientName={c.name} team={team} value={c.handlers.map((h) => h.id)} disabled={false} onChange={(handlers) => update({ handlers })} /> : <p className="text-muted-foreground">{c.handlers.map((h) => h.name).join(", ") || "Nobody yet"}</p>}
        <PrivateSwitch on={c.private} what="Only the people above, owners and admins see this client." onChange={(on) => update({ private: on })} />
      </Part>
      <Part title="People" action={!adding && <Quiet onClick={() => setAdding(true)}>Add</Quiet>}>
        {adding && <AddPerson client={c} onDone={() => setAdding(false)} />}
        {data.contacts.map((p) => (
          <PersonRow key={p.id} c={p} about={[p.clients.find((x) => x.id === c.id)?.role ?? p.title, p.phone ?? p.email].filter(Boolean).join(" · ")} />
        ))}
        {!data.contacts.length && !adding && <p className="text-muted-foreground">Nobody yet</p>}
      </Part>
      <Part title="Facts">
        <Facts facts={c.details} onSave={(details) => update({ details })} />
      </Part>
      <Part
        title="Good to know"
        action={
          <Button variant="ghost" className="-mr-2.5 h-10 text-muted-foreground" nativeButton={false} render={<Link href={`/knowledge?file=${encodeURIComponent(notesFile("clients", c))}`} />}>
            Their page
          </Button>
        }
      >
        <NoteList notes={data.known} />
      </Part>
      {!!files.data?.length && (
        <Part title="Files" action={files.data.length > 5 && <Quiet onClick={() => setAllFiles(!allFiles)}>{allFiles ? "Fewer" : `All ${files.data.length}`}</Quiet>}>
          {shownFiles?.map((f) => (
            <Link key={f.id} href={`/files?open=${f.id}`} className="flex min-h-14 items-center gap-3 border-b py-2 last:border-b-0">
              <FileTypeIcon file={f} className="size-5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{f.name}</span>
            </Link>
          ))}
        </Part>
      )}
    </div>
  );
}

// What was told to remember, a line each, with a cross to forget it
export function NoteList({ notes }: { notes: Note[] }) {
  const qc = useQueryClient();
  const forget = useSaveRecord((id: string) => api(`/notes/${id}/undo`, {}), { done: () => void qc.invalidateQueries({ queryKey: ["notes"] }) });
  if (!notes.length) return <p className="text-muted-foreground">Nothing yet</p>;
  return (
    <ul>
      {notes.map((n) => (
        <li key={n.id} className="flex items-start gap-2 border-b py-1.5 last:border-b-0">
          <span className="min-w-0 flex-1 py-1.5 break-words">{n.text}</span>
          <Button variant="ghost" size="icon" aria-label={`Forget: ${n.text}`} className="-mr-2 size-10 shrink-0 text-muted-foreground" onClick={() => forget.mutate(n.id)}>
            <XIcon />
          </Button>
        </li>
      ))}
    </ul>
  );
}

// A box to teach it one thing: saved where it belongs, with Undo
export function Tell({ client, placeholder }: { client?: Client; placeholder: string }) {
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const box = useRef<HTMLInputElement>(null);
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ["notes"] }), qc.invalidateQueries({ queryKey: recordsQueryKey })]);
  const undo = useMutation({ mutationFn: (id: string) => api(`/notes/${id}/undo`, {}), onError: (e) => toast.error(e.message), onSettled: refresh });
  const save = useMutation({
    mutationFn: () => api<Note>("/notes", { text, ...(client && { client: client.slug }) }),
    onSuccess: (n) => {
      setText("");
      box.current?.focus();
      toast(`Saved to ${n.place}`, { action: { label: "Undo", onClick: () => undo.mutate(n.id) } });
    },
    onSettled: refresh,
  });
  return (
    <form
      className="grid gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim() && !save.isPending) save.mutate();
      }}
    >
      <div className="flex gap-2">
        <Input ref={box} aria-label={placeholder} placeholder={placeholder} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} className="h-12 rounded-full bg-card px-5 text-base md:text-base" />
        {!!text.trim() && (
          <Button type="submit" className="h-12 rounded-full px-5" disabled={save.isPending}>
            Save
          </Button>
        )}
      </div>
      {save.error && <p className="text-sm text-destructive">{save.error.message}</p>}
    </form>
  );
}

// The sign-ins you saved for this client. Yours only, like every sign-in
function SignIns({ c }: { c: Client }) {
  const qc = useQueryClient();
  const { data } = useLogins();
  const [adding, setAdding] = useState(false);
  const [dialog, confirm] = useConfirm();
  const remove = useMutation({ mutationFn: (id: string) => api(`/logins/${id}`, undefined, "DELETE"), onError: (e) => toast.error(e.message), onSettled: () => qc.invalidateQueries({ queryKey: loginsQueryKey }) });
  const theirs = data?.filter((l) => l.client?.slug === c.slug);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      {dialog}
      {!theirs ? (
        <Skeleton className="h-16" />
      ) : theirs.length ? (
        <div>
          {theirs.map((l) => (
            <div key={l.id} className={ROW}>
              <KeyRoundIcon className="size-5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{l.site}</span>
                {l.username && <span className="block truncate text-sm text-muted-foreground">{l.username}</span>}
              </span>
              <Button variant="ghost" size="icon" className="-mr-2 size-10 text-muted-foreground" aria-label={`Delete the sign-in for ${l.site}`} onClick={() => confirm({ title: `Delete the sign-in for ${l.site}?`, description: "Emplio won't be able to use it any more.", onConfirm: () => remove.mutate(l.id) })}>
                <Trash2Icon />
              </Button>
            </div>
          ))}
        </div>
      ) : (
        <div className="grid gap-1 py-10 text-center">
          <p className="font-medium">No sign-ins yet</p>
          <p className="text-sm text-muted-foreground">Save one and Emplio signs in for {c.name}. It never sees the password.</p>
        </div>
      )}
      <Button variant="outline" className="h-11" onClick={() => setAdding(true)}>
        Add a sign-in
      </Button>
      {adding && <SaveLoginDialog client={c} onClose={() => setAdding(false)} onSaved={(l) => toast.success(`Saved ${l.site}`)} />}
    </div>
  );
}
