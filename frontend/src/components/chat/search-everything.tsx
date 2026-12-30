"use client";

import type { RecordHit, SavedJob, SearchHit } from "@emplio/shared";
import { useQuery } from "@tanstack/react-query";
import { Building2Icon, ClipboardListIcon, type LucideIcon, MessageSquareIcon, MessagesSquareIcon, PlayIcon, SquarePenIcon, TableIcon, UserIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { day, Snippet, useDebounced } from "@/components/chat/chat-search";
import { useDraft } from "@/components/chat/draft";
import { startLook } from "@/components/home/home-page";
import { StartJobDialog } from "@/components/home/job-dialogs";
import { type Item, useMoreItems } from "@/components/more/more-items";
import { Command, CommandInput, CommandItem, CommandList, CommandShortcut } from "@/components/ui/command";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { api, useClients, useConversations, useSavedJobs, useTasks } from "@/lib/api";
import { closeness } from "@/lib/closest";
import { MENU } from "@/lib/menu";
import { chatName, stateOf } from "@/lib/recent";
import { cn } from "@/lib/utils";

// One search over the whole app: jobs to start, clients, contacts, tasks, chats, pages and settings in one list, the
// closest on top whatever it is. Opened by the menu's button (firm.tsx) or ⌘K / Ctrl K, from any page.
const OPEN = "emplio:search";
export const openSearch = () => void dispatchEvent(new Event(OPEN));

export function SearchEverything() {
  const [open, setOpen] = useState(false);
  // stays while its dialog closes
  const [job, setJob] = useState<SavedJob>();
  const [starting, setStarting] = useState(false);
  const { groups, settings, dialogs } = useMoreItems();
  useEffect(() => {
    const show = () => setOpen(true);
    const mac = /Mac|iP(hone|ad)/.test(navigator.platform);
    const key = (e: KeyboardEvent) => {
      // on a Mac, Ctrl K is its own: it cuts the rest of the line
      if (e.key.toLowerCase() !== "k" || !(mac ? e.metaKey : e.ctrlKey) || e.shiftKey || e.altKey) return;
      e.preventDefault();
      if (!e.repeat) setOpen((o) => !o);
    };
    addEventListener(OPEN, show);
    addEventListener("keydown", key, true);
    return () => {
      removeEventListener(OPEN, show);
      removeEventListener("keydown", key, true);
    };
  }, []);
  return (
    <>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent showCloseButton={false} className="top-[12dvh] flex max-h-[70dvh] translate-y-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
          <DialogTitle className="sr-only">Search</DialogTitle>
          <Finder more={groups.flat()} settings={settings} onStart={(j) => (setJob(j), setStarting(true))} close={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
      {job && <StartJobDialog key={job.key} job={job} open={starting} onOpenChange={setStarting} />}
      {dialogs}
    </>
  );
}

type Hit = { id: string; icon: LucideIcon; name: string; about?: ReactNode; end?: string; start?: boolean; go: () => void; score: number };
const best = (hits: Hit[], n: number) => hits.filter((h) => h.score > 0).sort((a, b) => b.score - a.score).slice(0, n);
// the server found it by something not shown here (a phone number, a word in a message): after all that matches by name
const ELSEWHERE = 10;

function Finder({ more, settings, onStart, close }: { more: Item[]; settings: Item[]; onStart: (job: SavedJob) => void; close: () => void }) {
  const router = useRouter();
  const { newDraft } = useDraft();
  const [typed, setTyped] = useState("");
  const [moved, setMoved] = useState<{ q: string; id: string } | null>(null);
  const q = typed.trim();
  const settled = useDebounced(q);
  const asks = settled.length >= 2;
  const search = new URLSearchParams({ q: settled });
  const messages = useQuery({ queryKey: ["search", settled], queryFn: () => api<SearchHit[]>(`/search?${search}`), enabled: asks });
  const records = useQuery({ queryKey: ["search-records", settled], queryFn: () => api<RecordHit[]>(`/search/records?${search}`), enabled: asks });
  // only what was found for the words that are there now
  const fresh = asks && settled === q;
  const waiting = q.length >= 2 && (!fresh || messages.isPending || records.isPending);

  const jobs = useSavedJobs().data ?? [];
  const clients = useClients().data ?? [];
  const tasks = useTasks().data ?? [];
  const chats = useConversations().data ?? [];

  const to = (path: string) => () => router.push(path);
  const page = (i: Item): Hit => ({ id: `page/${i.name}`, icon: i.icon, name: i.name, end: i.end, go: typeof i.go === "string" ? to(i.go) : i.go, score: closeness(q, i.name, i.words) });
  const pages: Item[] = [
    ...MENU.map((m) => ({ name: m.label, icon: m.icon, go: m.href, words: "" })),
    { name: "New chat", icon: SquarePenIcon, go: () => (newDraft(), router.push("/chat")), words: "ask message write talk" },
    { name: "Jobs", icon: PlayIcon, go: "/home", words: "start work automations repeat" },
    { name: "All chats and jobs", icon: MessagesSquareIcon, go: "/chats", words: "history old past messages conversations" },
    { name: "Contacts", icon: UserIcon, go: "/contacts", words: "people phone email" },
    { name: "Tables", icon: TableIcon, go: "/database", words: "database leads rows data" },
    ...more,
  ];

  const found = () => {
    const taskHits = best(
      tasks.map((t): Hit => {
        const over = t.status === "done" || t.status === "cancelled";
        // what Emplio has begun opens in its chat, where the work is
        const chat = !t.assigneeId && (t.running || t.status !== "todo") && t.workConversationId;
        const state = t.assigneeId ? (over ? "Done" : t.assigneeName) : t.status === "todo" && !t.dueAt && !t.running ? "Emplio" : stateOf(t).label;
        return { id: `task/${t.id}`, icon: ClipboardListIcon, name: t.title, about: [state, t.clientName].filter(Boolean).join(" · "), end: "Task", go: to(chat ? `/chat/${chat}` : `/tasks?task=${t.id}`), score: closeness(q, t.title, t.clientName ?? "") - (over ? 2 : 0) };
      }),
      10,
    );
    const chatHits = best(
      chats.map((c): Hit => {
        const name = chatName(c);
        return { id: `chat/${c.id}`, icon: MessageSquareIcon, name, about: day(c.updatedAt), end: "Chat", go: to(`/chat/${c.id}`), score: closeness(q, name) };
      }),
      10,
    );
    // each client, contact and chat once, though the server finds it too
    const listed = new Set([...chatHits.map((h) => h.id), ...taskHits.flatMap((h) => tasks.filter((t) => h.id === `task/${t.id}`).map((t) => `chat/${t.workConversationId}`))]);
    const clientHits = clients.map((c): Hit => ({ id: `client/${c.slug}`, icon: Building2Icon, name: c.name, about: c.stage, end: "Client", go: to(`/clients/${c.slug}`), score: closeness(q, c.name) + 2 * Number(closeness(q, c.name) > 0) })).filter((h) => h.score > 0);
    for (const h of clientHits) listed.add(h.id);
    const recordHits = (fresh ? (records.data ?? []) : [])
      .map((r): Hit => ({ id: `${r.kind}/${r.slug}`, icon: r.kind === "client" ? Building2Icon : UserIcon, name: r.name, about: r.line, end: r.kind === "client" ? "Client" : "Contact", go: to(r.href), score: closeness(q, r.name, r.line) || ELSEWHERE }))
      .filter((h) => !listed.has(h.id));
    const messageHits = (fresh ? (messages.data ?? []) : [])
      .map((m): Hit => ({ id: `chat/${m.conversationId}`, icon: MessageSquareIcon, name: m.title, about: m.snippet ? <Snippet text={m.snippet.replace(/\s+/g, " ")} /> : day(m.createdAt), end: "Chat", go: to(`/chat/${m.conversationId}${m.messageId ? `#m-${m.messageId}` : ""}`), score: closeness(q, m.title) || ELSEWHERE - 1 }))
      .filter((h) => !listed.has(h.id));
    const jobHits = jobs.map((j): Hit => {
      const score = closeness(q, j.name, `${j.hint} ${j.group ?? ""}`);
      return { id: `job/${j.key}`, icon: PlayIcon, name: j.name, about: j.hint, start: true, go: () => onStart(j), score: score && score + 3 };
    });
    // as close as each other: a job to start, a client, a page, then the rest
    return best([...jobHits, ...clientHits, ...[...settings, ...pages].map(page), ...taskHits, ...recordHits, ...chatHits, ...messageHits], 50);
  };
  // nothing typed yet: the pages, to go to one
  const hits = q ? found() : pages.map(page);
  // the top one, unless they moved to another: something closer coming in from the server takes its place
  const first = hits[0]?.id ?? "";
  const on = moved?.q === q && hits.some((h) => h.id === moved.id) ? moved.id : first;

  return (
    <Command value={on} onValueChange={(id) => setMoved(id === first ? null : { q, id })} shouldFilter={false} vimBindings={false} label="Search" className="min-h-0 rounded-none! p-0 **:data-[slot=command-input-wrapper]:p-2 **:data-[slot=input-group]:h-11!">
      <CommandInput autoFocus value={typed} onValueChange={setTyped} placeholder="Search jobs, clients, tasks, settings…" className="text-base" />
      <CommandList className="max-h-none min-h-0 flex-1 p-2 pt-0">
        {hits.map((h) => (
          <CommandItem key={h.id} value={h.id} onSelect={() => (close(), h.go())} className="min-h-12 gap-3 px-3 py-2">
            <h.icon className="size-5 text-muted-foreground" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-base font-medium">{h.name}</span>
              {h.about && <span className="block truncate text-sm text-muted-foreground">{h.about}</span>}
            </span>
            <CommandShortcut className="shrink-0 tracking-normal">{h.start ? <span className={cn(startLook, "grid place-items-center")}>Start</span> : h.end}</CommandShortcut>
          </CommandItem>
        ))}
        {!hits.length && (
          <p role="status" className="px-3 py-6 text-base text-muted-foreground">
            {waiting ? "Searching…" : <>Nothing found for &quot;{q}&quot;.</>}
          </p>
        )}
      </CommandList>
    </Command>
  );
}
