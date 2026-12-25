"use client";

import type { KnowledgeFolder } from "@emplio/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BriefcaseIcon, Building2Icon, ChevronLeftIcon, ChevronRightIcon, FileCodeIcon, FileTextIcon, FolderIcon, FolderKanbanIcon, PencilIcon, SearchIcon, UserIcon, UsersIcon } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useDeferredValue, useEffect, useState } from "react";
import { MessageResponse } from "@/components/ai-elements/message";
import { useAskOpen } from "@/components/chat/composer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { api, useClients, useContacts } from "@/lib/api";
import { toast } from "sonner";
import { HandlerPicker, useTeam } from "@/components/clients/parts";
import { MemoryTabs } from "@/components/knowledge/memory-tabs";

const KEY = ["knowledge"];
// where a [[kind/name]] link opens in the app; null: a note, opened here
export function thingHref(to: string) {
  const [kind, name, more] = to.split("/");
  if (!name || more) return null;
  return kind === "clients" ? `/clients/${name}` : kind === "team" ? "/team" : kind === "contacts" ? `/contacts?open=${encodeURIComponent(to)}` : null;
}
type Open = { repo: string; path: string };
// a thing's page (clients/northwind/index.md) by its folder's name
const nameOf = (path: string) => path.replace(/\/index\.md$/, "").split("/").pop()!.replace(/\.md$/, "");
const dirOf = (path: string) => path.split("/").slice(0, -1).join("/");
// where the AI employee finds the file on its computer
// [[clients/northwind]] is that folder's index.md; [[knowledge/pricing]] or [[clients/northwind/decisions]] a note
const LINK = /\[\[([a-z0-9][a-z0-9-]*(?:\/[a-z0-9][a-z0-9-]*)+)\]\]/g;
const linkFile = (p: string) => `${p}${p.split("/").length === 2 && p.split("/")[0]! in KIND_ICON ? "/index" : ""}.md`;
const linkName = (p: string, titles?: { to: string; title: string | null }[]) =>
  titles?.find((l) => l.to === p)?.title ?? (p.split("/")[0]! in KIND_ICON ? p.split("/").slice(1).join(" · ") : p.split("/").pop()!).replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
// where Emplio has it: me/ for one's own; a team member's "Shared with me" (the owners' files) in their shared/
const agentPath = (o: Open, shared = false) => `${o.repo.startsWith("me-") ? "me" : o.repo === "restricted" && shared ? "shared" : o.repo}/${o.path}`;

// A note's header block (--- key: value --- at the top, as skills have) as fields, and the text after it.
// ponytail: flat keys only; a list's "- item" lines become one item a line, a nested value shows as its raw lines
export function splitNote(text: string) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!m) return { fields: [], body: text };
  const fields: [string, string][] = [];
  for (const line of m[1]!.split(/\r?\n/)) {
    const kv = /^([\w][\w -]*):\s*(.*)$/.exec(line);
    if (kv) fields.push([kv[1]!, kv[2]!]);
    else if (fields.length) fields[fields.length - 1]![1] += `\n${line.trim()}`;
  }
  const unquote = (v: string) => v.trim().replace(/^(["'])([\s\S]*)\1$/, "$2").trim();
  const clean = (v: string) => (/^\s*\n?- /.test(v) ? v.trim().split("\n").map((l) => unquote(l.replace(/^- /, ""))).join("\n") : unquote(v.trim().replace(/^[>|]-?\s*/, "")));
  return { fields: fields.map(([k, v]) => [k, clean(v)] as [string, string]), body: text.slice(m[0].length) };
}

// What the AI employee knows, as notes: the company's, restricted (owners and admins), and the person's own.
// Read here; changes go through the AI employee ("Suggest a change" opens a chat about the note), so they're
// made the way the rest of its files are, and staff changes to company notes become proposals.
export function KnowledgePage() {
  const router = useRouter();
  const folders = useQuery({ queryKey: KEY, queryFn: () => api<KnowledgeFolder[]>("/knowledge") });
  const [open, setOpen] = useState<Open | null>(null);
  // code (tools, scripts, pages) stays behind a notice until asked for: owners read notes, not Python
  const [codeShown, setCodeShown] = useState<string | null>(null);
  const isCode = !!open && !/\.(md|txt)$/i.test(open.path);
  const file = useQuery({
    queryKey: [...KEY, open?.repo, open?.path],
    queryFn: () => api<{ text: string }>(`/knowledge/file?${new URLSearchParams(open!)}`),
    enabled: !!open,
  });
  // /knowledge?file=company/x.md (an @mentioned note clicked in a chat): open it
  const asked = useSearchParams().get("file");
  const shared = !!folders.data?.some((f) => f.label === "Shared with me");
  useEffect(() => {
    const f = asked && folders.data?.find((f) => asked.startsWith(`${agentPath({ repo: f.repo, path: "" }, shared)}`));
    if (f) setOpen({ repo: f.repo, path: asked.slice(agentPath({ repo: f.repo, path: "" }, shared).length) });
    // a private client's notes, for a team member who handles them, as an owner's chat names them
    else if (asked?.startsWith("restricted/") && folders.data) setOpen({ repo: "restricted", path: asked.slice("restricted/".length) });
  }, [asked, folders.data, shared]);
  const [q, setQ] = useState("");
  const words = useDeferredValue(q.trim());
  const found = useQuery({
    queryKey: [...KEY, "search", words],
    queryFn: () => api<{ repo: string; path: string; line: string }[]>(`/knowledge/search?${new URLSearchParams({ q: words })}`),
    enabled: !!words,
  });
  // notes whose name has the words first, then ones with them inside
  const named = words
    ? (folders.data ?? []).flatMap((f) => f.files.filter((p) => p.toLowerCase().includes(words.toLowerCase())).map((path) => ({ repo: f.repo, path, line: "" })))
    : [];
  const hits = [...named, ...(found.data ?? []).filter((h) => !named.some((n) => n.repo === h.repo && n.path === h.path))];
  const folder = folders.data?.find((f) => f.repo === open?.repo);
  const note = file.data && splitNote(file.data.text);
  // a client's, contact's, project's… page (<kind>/<name>/index.md): its [[folder/name]] links get their titles
  const thing = open?.repo === "company" && /^(clients|contacts|team|services|projects)\/[^/]+\/index\.md$/.test(open.path) ? open.path.slice(0, -"/index.md".length) : "";
  const backlinks = useQuery({ queryKey: [...KEY, "links", open?.repo, open?.path], queryFn: () => api<string[]>(`/knowledge/links?${new URLSearchParams(open!)}`), enabled: !!open?.path.endsWith(".md") });
  // a client, contact, teammate, service or project lives in the company's files; any other link, in the note's own folder
  const linkTo = (p: string) => `/knowledge?file=${encodeURIComponent(agentPath({ repo: p.split("/")[0]! in KIND_ICON ? "company" : open!.repo, path: linkFile(p) }, shared))}`;
  // the tree names a thing's folder by its title (Northwind Traders), not its index.md
  const thingTitles = useRecordTitles();
  const titles = [...thingTitles].map(([to, title]) => ({ to, title }));
  useAskOpen(open && { kind: "note", title: (thing && thingTitles.get(thing)) || nameOf(open.path), ref: agentPath(open, shared) });

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      {/* the tabs stay put when a note opens; on a phone a note is its own screen, with the back arrow to return */}
      <header className={`flex h-14 shrink-0 items-center gap-2 border-b px-3 ${open ? "max-md:hidden" : ""}`}>
        <SidebarTrigger />
        <h1 className="sr-only">Memory</h1>
        <MemoryTabs />
      </header>

      <div className="flex min-h-0 flex-1">
        <nav className={`under-tabs w-full shrink-0 overflow-y-auto border-r p-3 md:block md:w-64 ${open ? "hidden" : ""}`} aria-label="Notes">
          <div className="relative mb-3">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search notes" aria-label="Search notes" className="h-8 pl-8 text-sm" />
          </div>
          {folders.isPending && <Skeleton className="h-40 rounded-xl" />}
          {folders.error && <p className="p-2 text-sm text-destructive">{folders.error.message}</p>}
          {words ? (
            <div>
              {hits.map((h) => (
                <button
                  key={`${h.repo}/${h.path}`}
                  type="button"
                  onClick={() => setOpen({ repo: h.repo, path: h.path })}
                  aria-current={open?.repo === h.repo && open.path === h.path}
                  className="block w-full rounded-md px-2 py-1.5 text-left hover:bg-muted aria-[current=true]:bg-accent"
                >
                  <span className="flex items-center gap-2 text-sm">
                    <FileTextIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate">{nameOf(h.path)}</span>
                  </span>
                  <span className="block truncate pl-5.5 text-xs text-muted-foreground">
                    {h.line || [folders.data?.find((f) => f.repo === h.repo)?.label, dirOf(h.path)].filter(Boolean).join(" / ")}
                  </span>
                </button>
              ))}
              {!hits.length && !found.isFetching && <p className="px-2 text-xs text-muted-foreground">Nothing matches.</p>}
            </div>
          ) : folders.data?.map((f) => (
            <section key={f.repo} className="mb-4">
              <div className="flex h-8 items-center px-2 text-xs font-medium text-muted-foreground">{f.label}</div>
              {f.files.length ? (
                <Tree paths={f.files} dir="" depth={0} open={open?.repo === f.repo ? open.path : null} onOpen={(path) => setOpen({ repo: f.repo, path })} titles={f.repo === "company" ? thingTitles : undefined} />
              ) : (
                <p className="px-2 text-xs text-muted-foreground">No notes yet.</p>
              )}
            </section>
          ))}
        </nav>

        <main className={`under-tabs min-w-0 flex-1 overflow-y-auto ${open ? "" : "hidden md:block"}`}>
          {open && (
            <div className="material sticky top-0 z-10 flex h-14 items-center gap-2 border-b px-3 md:h-11">
              <Button size="icon" variant="ghost" className="md:hidden" aria-label="All notes" onClick={() => setOpen(null)}>
                <ChevronLeftIcon />
              </Button>
              <h2 className="min-w-0 truncate font-sans text-sm font-medium tracking-normal md:px-1">
                <span className="hidden text-muted-foreground md:inline">
                  {folder?.label} / {dirOf(open.path.replace(/\/index\.md$/, "")) && `${dirOf(open.path.replace(/\/index\.md$/, ""))} / `}
                </span>
                {(thing && thingTitles.get(thing)) || nameOf(open.path)}
              </h2>
              {thing && thingHref(thing) && (
                <Button size="sm" variant="outline" className="ml-auto shrink-0 gap-1.5" nativeButton={false} render={<Link href={thingHref(thing)!} />}>
                  Open {thingTitles.get(thing) ?? "page"}
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                className={`${thing && thingHref(thing) ? "" : "ml-auto "}shrink-0 gap-1.5`}
                onClick={() => router.push(`/chat?file=${encodeURIComponent(agentPath(open, shared))}`)}
              >
                <PencilIcon className="size-3.5" /> Suggest a change
              </Button>
            </div>
          )}
          {!open ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center text-sm text-muted-foreground">
              <FileTextIcon className="size-8 opacity-40" />
              Pick a note to read it.
            </div>
          ) : file.isPending ? (
            <Skeleton className="m-6 h-64 rounded-xl" />
          ) : file.error ? (
            <p className="p-6 text-sm text-destructive">{file.error.message}</p>
          ) : isCode && codeShown !== `${open.repo}/${open.path}` ? (
            <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
              <FileCodeIcon className="size-8 text-muted-foreground opacity-60" />
              <p className="text-sm font-medium">This is code Emplio wrote to do its work better.</p>
              <p className="max-w-sm text-sm text-muted-foreground">You don&apos;t need to read it. Emplio uses it behind the scenes. Want to see it anyway?</p>
              <Button size="sm" variant="outline" onClick={() => setCodeShown(`${open.repo}/${open.path}`)}>
                Show the code
              </Button>
            </div>
          ) : (
            <article className={`mx-auto px-6 py-6 ${isCode ? "code-full min-h-[calc(100%-2.75rem)] max-w-5xl pb-36" : "max-w-3xl"}`}>
              {!!note!.fields.length && (
                <dl className="mb-6 grid grid-cols-[minmax(6rem,auto)_1fr] gap-x-4 gap-y-2 rounded-lg border bg-muted p-4 text-sm">
                  {note!.fields.map(([k, v]) => (
                    <div key={k} className="contents">
                      <dt className="text-muted-foreground">{k}</dt>
                      <dd className="whitespace-pre-line">
                        <Linked text={v} prefix="" titles={titles} hrefOf={linkTo} />
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
              {/* a tool, script or list: shown as the code it is */}
              {open.repo === "restricted" && !shared && <PagePeople key={open.path} path={open.path} />}
              <MessageResponse codeBlockMaxHeight={0}>{open.path.endsWith(".md") ? note!.body.replace(LINK, (_, p: string) => `[${linkName(p, titles)}](${linkTo(p)})`) : "````" + open.path.split(".").pop() + "\n" + file.data!.text.slice(0, 100_000) + (file.data!.text.length > 100_000 ? "\n… (the rest is too long to show here)" : "") + "\n````"}</MessageResponse>
              {!!backlinks.data?.length && (
                <div className="mt-8 border-t pt-4 text-sm">
                  <p className="mb-2 text-muted-foreground">Linked from</p>
                  <div className="flex flex-wrap gap-1.5">
                    {backlinks.data.map((p) => (
                      <Badge key={p} variant="secondary" render={<button type="button" onClick={() => setOpen({ repo: open.repo, path: p })} />}>
                        <FileTextIcon data-icon="inline-start" />
                        {(p.endsWith("/index.md") && thingTitles.get(p.slice(0, -"/index.md".length))) || nameOf(p)}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}
            </article>
          )}
        </main>
      </div>
    </div>
  );
}

// A page of the owners' folder (pay, HR): owners and admins see it, and whoever is put on it here (backend private.ts)
function PagePeople({ path }: { path: string }) {
  const qc = useQueryClient();
  const key = [...KEY, "people", path];
  const now = useQuery({ queryKey: key, queryFn: () => api<{ people: { id: string; name: string }[] | null }>(`/knowledge/people?${new URLSearchParams({ path })}`) });
  const team = (useTeam().data ?? []).filter((m) => m.role === "member");
  const people = now.data?.people;
  if (!people || !team.length) return null;
  const save = (ids: string[]) =>
    void api<{ people: { id: string; name: string }[] }>("/knowledge/people", { path, people: ids }, "PUT").then(
      (r) => qc.setQueryData(key, r),
      (e: Error) => toast.error(e.message),
    );
  return (
    <div className="mb-6 flex items-center gap-3 text-sm">
      <span className="shrink-0 text-muted-foreground">Also seen by</span>
      <HandlerPicker clientName="this page" team={team} value={people.map((p) => p.id)} disabled={false} onChange={save} />
    </div>
  );
}

const KIND_ICON: Record<string, typeof UserIcon> = { clients: Building2Icon, contacts: UserIcon, team: UsersIcon, services: BriefcaseIcon, projects: FolderKanbanIcon };
// A field's [[folder/name]] links as chips that open that thing's index.md ([[folder/name/note]]: that note); other
// text as it is.
// hrefOf: where a link goes instead (a client's chip to the Clients page)
// "clients/northwind" → "Northwind Traders", for every record and teammate: the tree's folder names and [[links]]
function useRecordTitles() {
  const lists = [useClients().data, useContacts().data] as const;
  const team = useTeam().data ?? [];
  const kinds = ["clients", "contacts"] as const;
  return new Map<string, string>([
    ...kinds.flatMap((k, i) => (lists[i] ?? []).map((r) => [`${k}/${r.slug}`, r.name] as [string, string])),
    ...team.flatMap((m) => (m.slug ? [[`team/${m.slug}`, m.name ?? m.email] as [string, string]] : [])),
  ]);
}

export function Linked({ text, prefix, titles, hrefOf }: { text: string; prefix: string; titles?: { to: string; title: string | null }[]; hrefOf?: (to: string) => string | null }) {
  const parts = text.split(LINK);
  if (parts.length === 1) return text;
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {parts.map((p, i) => {
        if (i % 2 === 0) return p.replace(/^[\s,"]+|[\s,"]+$/g, "") ? <span key={i}>{p}</span> : null;
        const Icon = KIND_ICON[p.split("/")[0]!] ?? FileTextIcon;
        const name = linkName(p, titles);
        return (
          <Badge key={i} variant="secondary" render={<Link href={hrefOf?.(p) ?? `/knowledge?file=${encodeURIComponent(prefix + linkFile(p))}`} />}>
            <Icon data-icon="inline-start" />
            {name}
          </Badge>
        );
      })}
    </span>
  );
}

// One folder's notes and, nested under it, its subfolders (closed until clicked). A thing's folder (one with an
// index.md) goes by its title: one row when that's all it holds, else its page first inside it.
function Tree({ paths, dir, depth, open, onOpen, titles }: { paths: string[]; dir: string; depth: number; open: string | null; onOpen: (path: string) => void; titles?: Map<string, string> }) {
  const inside = (p: string) => !dir || p.startsWith(`${dir}/`);
  const rest = (p: string) => (dir ? p.slice(dir.length + 1) : p);
  const isPage = (p: string) => p.endsWith("/index.md") && paths.includes(p);
  const mine = paths.filter((p) => inside(p) && !rest(p).includes("/")).sort((a, b) => Number(isPage(b)) - Number(isPage(a)));
  const subs = [...new Set(paths.filter((p) => inside(p) && rest(p).includes("/")).map((p) => rest(p).split("/")[0]!))].sort();
  const pad = { paddingLeft: `${0.5 + depth * 1}rem` };
  const title = (folder: string) => titles?.get(folder) ?? folder.split("/").pop()!.replace(/-/g, " ").replace(/^\w/, (c) => c.toUpperCase());
  const row = (p: string, label: string, extra = 0) => (
    <Button
      key={p}
      variant="ghost"
      onClick={() => onOpen(p)}
      aria-current={open === p}
      style={{ paddingLeft: `${0.5 + depth * 1 + extra}rem` }}
      className={`h-auto w-full justify-start gap-2 py-1.5 pr-2 text-left font-normal whitespace-normal ${open === p ? "bg-accent font-medium" : ""}`}
    >
      <FileTextIcon className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="truncate">{label}</span>
    </Button>
  );
  return (
    <>
      {subs.map((name) => {
        const sub = dir ? `${dir}/${name}` : name;
        // just its page: one row, by its title
        if (paths.filter((p) => p.startsWith(`${sub}/`)).every((p) => p === `${sub}/index.md`)) return row(`${sub}/index.md`, title(sub), depth ? 1.25 : 0);
        return (
          <details key={sub} open={!!open?.startsWith(`${sub}/`) || undefined}>
            <summary style={pad} className="flex cursor-pointer list-none items-center gap-1.5 rounded-md py-1.5 pr-2 text-sm hover:bg-muted [&::-webkit-details-marker]:hidden">
              {/* its own folder's open state only: group-open would also turn every arrow nested inside an open folder */}
              <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground transition-transform [details[open]>summary>&]:rotate-90" />
              <FolderIcon className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate">{name}</span>
            </summary>
            <Tree paths={paths} dir={sub} depth={depth + 1} open={open} onOpen={onOpen} titles={titles} />
          </details>
        );
      })}
      {mine.map((p) => row(p, isPage(p) && dir ? title(dir) : nameOf(p), depth ? 1.25 : 0))}
    </>
  );
}
