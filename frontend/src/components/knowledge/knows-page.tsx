"use client";

// What Emplio knows, simply: a box to teach it, the team's and your own, a line each, and the longer documents
import type { KnowledgeFolder, Note } from "@emplio/shared";
import { useQuery } from "@tanstack/react-query";
import { ChevronRightIcon } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { NoteList, Tell } from "@/components/clients/clients-page";
import { KnowledgePage } from "@/components/knowledge/knowledge-page";
import { Button } from "@/components/ui/button";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";

const titleOf = (path: string) => {
  const name = path.replace(/\/index\.md$/, "").replace(/\.md$/, "").split("/").pop()!.replace(/[-_]+/g, " ");
  return name.charAt(0).toUpperCase() + name.slice(1);
};

// a note's address (?file=) or ?all: the notes themselves; else what it knows, simply
export function Knowledge() {
  const params = useSearchParams();
  return params.has("file") || params.has("all") ? <KnowledgePage /> : <KnowsPage />;
}

function KnowsPage() {
  const notes = useQuery({ queryKey: ["notes"], queryFn: () => api<{ company: Note[]; me: Note[] }>("/notes") });
  const folders = useQuery({ queryKey: ["knowledge"], queryFn: () => api<KnowledgeFolder[]>("/knowledge") });
  // the documents: knowledge/ in the company's files, the owners' and their own
  const documents = (folders.data ?? []).flatMap((f) => f.files.filter((p) => /^knowledge\/.+\.md$/.test(p)).map((p) => ({ title: titleOf(p), file: `${f.repo.startsWith("me-") ? "me" : f.label === "Shared with me" ? "shared" : f.repo}/${p}` })));
  const list = (title: string, who: string, items?: Note[]) => (
    <section>
      <h2 className="font-semibold">{title}</h2>
      <p className="pb-1 text-sm text-muted-foreground">{who}</p>
      {items ? <NoteList notes={items} /> : <Skeleton className="h-16" />}
    </section>
  );
  return (
    <div className="under-tabs relative min-h-0 flex-1 overflow-y-auto">
      <SidebarTrigger className="absolute top-3 left-3" />
      <div className="mx-auto grid w-full max-w-3xl grid-cols-[minmax(0,1fr)] gap-6 px-4 pt-2 pb-4 md:pt-14">
        <h1 className="text-2xl font-semibold">What Emplio knows</h1>
        <Tell placeholder="Teach it something" />
        {list("Company", "Everyone on your team", notes.data?.company)}
        {list("Me", "Only you", notes.data?.me)}
        {documents.length > 0 && (
          <section>
            <h2 className="pb-1 font-semibold">Documents</h2>
            {documents.map((d) => (
              <Link key={d.file} href={`/knowledge?file=${encodeURIComponent(d.file)}`} className="flex min-h-12 items-center gap-3 border-b py-2 last:border-b-0">
                <span className="min-w-0 flex-1 truncate">{d.title}</span>
                <ChevronRightIcon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
              </Link>
            ))}
          </section>
        )}
        <Button variant="ghost" className="-ml-2.5 h-10 justify-self-start text-muted-foreground" nativeButton={false} render={<Link href="/knowledge?all" />}>
          See everything as notes and a map
        </Button>
      </div>
    </div>
  );
}
