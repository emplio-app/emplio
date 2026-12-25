"use client";

// Everything Emplio made and everything people attached, from any chat (backend made.ts), newest first; found by name
// and by the words inside. Opening one shows it in a panel beside the list; ?open=<id> (the link a phone chat gets, a
// client's page) opens it straight away. Below them, the tables Emplio keeps.
import type { DbTable, MadeFile } from "@emplio/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRightIcon, DownloadIcon, FileDownIcon, LinkIcon, MessageSquareIcon, MoreHorizontalIcon, PencilIcon, Trash2Icon } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useDeferredValue, useState } from "react";
import { toast } from "sonner";
import { imageHref } from "@/components/chat/attachments";
import { useRole } from "@/components/clients/parts";
import { useConfirm } from "@/components/confirm";
import { download, FilePanel, FileTypeIcon, kindOf, madeQueryKey, savePdf, type Shown } from "@/components/files/file-viewer";
import { heading } from "@/components/knowledge/database-page";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { inApp } from "@/lib/save-file";
import { copyText } from "@/lib/utils";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const shownOf = (f: MadeFile): Shown => ({ id: f.id, url: f.url, name: f.name, mediaType: f.mediaType });

export function FilesPage() {
  const qc = useQueryClient();
  const router = useRouter();
  const params = useSearchParams();
  const { admin } = useRole();
  const [q, setQ] = useState("");
  const [count, setCount] = useState(30);
  const words = useDeferredValue(q.trim());
  const [opened, setOpened] = useState<Shown | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirmDialog, confirm] = useConfirm();

  const files = useQuery({ queryKey: [...madeQueryKey, "list", words], queryFn: () => api<MadeFile[]>(`/made${words ? `?${new URLSearchParams({ q: words })}` : ""}`), placeholderData: (prev) => prev });
  // the owner's and admins' to look at, as the server has it
  const tables = useQuery({ queryKey: ["database"], queryFn: () => api<DbTable[]>("/database/tables"), enabled: admin });
  const openId = params.get("open");
  const linked = useQuery({ queryKey: [...madeQueryKey, openId], queryFn: () => api<MadeFile>(`/made/${openId}`), enabled: !!openId });
  const current = opened ?? (openId && linked.data ? shownOf(linked.data) : null);
  const close = () => {
    setOpened(null);
    if (openId) router.replace("/files");
  };

  const settled = { onError: (e: Error) => void toast.error(e.message), onSettled: () => qc.invalidateQueries({ queryKey: madeQueryKey }) };
  const rename = useMutation({ mutationFn: ({ id, name }: { id: string; name: string }) => api(`/made/${id}`, { name }, "PATCH"), ...settled });
  const remove = useMutation({ mutationFn: (id: string) => api(`/made/${id}`, undefined, "DELETE"), ...settled });
  const unshare = useMutation({ mutationFn: (id: string) => api(`/made/${id}/share`, undefined, "DELETE"), onSuccess: () => toast("The link no longer works"), ...settled });
  const share = useMutation({
    mutationFn: async (f: MadeFile) => {
      const url = f.shareUrl ?? (await api<{ url: string }>(`/made/${f.id}/share`, {})).url;
      const copied = await copyText(url).then(() => true, () => false);
      toast(copied ? "Link copied" : url, { description: "Anyone with it can open this file.", action: { label: "Stop sharing", onClick: () => unshare.mutate(f.id) } });
    },
    ...settled,
  });
  // the owner and admins see everyone's: then say whose each one is
  const several = new Set(files.data?.map((f) => f.userName)).size > 1;

  return (
    <div className="flex min-h-0 flex-1">
      <div className="under-tabs relative min-h-0 min-w-0 flex-1 overflow-y-auto">
        <SidebarTrigger className="absolute top-3 left-3" />
        <div className="mx-auto grid w-full max-w-3xl grid-cols-[minmax(0,1fr)] gap-4 px-4 pt-2 pb-4 md:pt-14">
          <h1 className="text-2xl font-semibold">Files</h1>
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a file" aria-label="Find a file" className="h-11" />
          {files.isPending ? (
            <div className="grid gap-3">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-12" />
              ))}
            </div>
          ) : files.error ? (
            <p className="text-sm text-destructive">{files.error.message}</p>
          ) : !files.data?.length ? (
            <p className="py-10 text-center text-sm text-muted-foreground">{words ? "Nothing matches." : "Files from your chats and jobs show up here."}</p>
          ) : (
            <ul>
              {files.data.slice(0, count).map((f) => (
                <li key={f.id} className="flex min-h-16 items-center gap-1 border-b py-2 last:border-b-0">
                  {renaming === f.id ? (
                    <form
                      className="flex-1"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const name = String(new FormData(e.currentTarget).get("name") ?? "").trim();
                        if (name && name !== f.name) rename.mutate({ id: f.id, name });
                        setRenaming(null);
                      }}
                    >
                      <Input name="name" defaultValue={f.name} autoFocus aria-label="New name" className="h-11" onBlur={(e) => e.currentTarget.form?.requestSubmit()} />
                    </form>
                  ) : (
                    <button type="button" onClick={() => setOpened(shownOf(f))} className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left">
                      <span className="relative grid size-10 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
                        {kindOf(f) === "image" ? (
                          // eslint-disable-next-line @next/next/no-img-element -- our own stored file
                          <img src={imageHref(f.url, 40)} alt="" loading="lazy" decoding="async" className="absolute inset-0 size-full rounded-md object-cover" />
                        ) : (
                          <FileTypeIcon file={f} className="size-5" />
                        )}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{f.name}</span>
                        <span className="block truncate text-sm text-muted-foreground">{[day(f.updatedAt), several && f.userName].filter(Boolean).join(" · ")}</span>
                      </span>
                    </button>
                  )}
                  <Button variant="outline" className="h-10 px-3 max-sm:hidden" disabled={share.isPending} onClick={() => share.mutate(f)}>
                    Share link
                  </Button>
                  <DropdownMenu>
                    <DropdownMenuTrigger render={<Button size="icon" variant="ghost" aria-label="File options" className="-mr-2 size-10 shrink-0 text-muted-foreground" />}>
                      <MoreHorizontalIcon />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-48" finalFocus={false}>
                      <DropdownMenuItem onClick={() => share.mutate(f)}>
                        <LinkIcon /> {f.shareUrl ? "Copy link" : "Share link"}
                      </DropdownMenuItem>
                      {f.shareUrl && (
                        <DropdownMenuItem onClick={() => unshare.mutate(f.id)}>
                          <LinkIcon /> Stop sharing
                        </DropdownMenuItem>
                      )}
                      {f.conversationId && (
                        <DropdownMenuItem onClick={() => router.push(`/chat/${f.conversationId}`)}>
                          <MessageSquareIcon /> Go to its chat
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuItem onClick={() => download({ url: f.url, name: f.name, mediaType: f.mediaType })}>
                        <DownloadIcon /> Download
                      </DropdownMenuItem>
                      {/\.(md|txt)$/i.test(f.name) && !inApp() && (
                        <DropdownMenuItem onClick={() => void savePdf({ url: f.url, name: f.name, mediaType: f.mediaType })}>
                          <FileDownIcon /> Download as PDF
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuItem onClick={() => setRenaming(f.id)}>
                        <PencilIcon /> Rename
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        variant="destructive"
                        onClick={() => confirm({ title: "Delete this file?", description: <>&ldquo;{f.name}&rdquo; will be deleted{f.shareUrl ? " and its share link will stop working" : ""}.</>, onConfirm: () => remove.mutate(f.id) })}
                      >
                        <Trash2Icon /> Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </li>
              ))}
              {files.data.length > count && (
                <Button variant="ghost" className="mt-1 text-muted-foreground" onClick={() => setCount(count + 50)}>
                  Show older
                </Button>
              )}
            </ul>
          )}
          {!words && !!tables.data?.length && (
            <section>
              <h2 className="pb-1 font-semibold">Tables</h2>
              {tables.data.map((t) => (
                <Link key={t.name} href={`/database?table=${encodeURIComponent(t.name)}`} className="flex min-h-12 items-center gap-3 border-b py-2 last:border-b-0">
                  <span className="min-w-0 flex-1 truncate">{heading(t.name)}</span>
                  {t.rows !== null && <span className="text-sm text-muted-foreground tabular-nums">{t.rows}</span>}
                  <ChevronRightIcon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
                </Link>
              ))}
            </section>
          )}
        </div>
      </div>
      {confirmDialog}
      <FilePanel file={current} onClose={close} />
    </div>
  );
}
