"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { EyeOffIcon, MoreHorizontalIcon, PencilIcon, PlusIcon, Trash2Icon, Undo2Icon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { RenameInput } from "@/components/chat/app-sidebar";
import { SearchResults } from "@/components/chat/chat-search";
import { useDraft } from "@/components/chat/draft";
import { Lines, Mark } from "@/components/chat/recent";
import { useConfirm } from "@/components/confirm";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { api, conversationsQueryKey, useArchiveConversation, useRenameConversation } from "@/lib/api";
import { useRecent, type Recent } from "@/lib/recent";
import { cn } from "@/lib/utils";
import { dayText } from "@/lib/when";

// Every chat and job, the chat they share with their phone on top
export function ChatsPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { newDraft } = useDraft();
  const { main, items, hidden } = useRecent();
  const [q, setQ] = useState("");
  const [shown, setShown] = useState(30);
  const [showHidden, setShowHidden] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dialog, confirm] = useConfirm();
  const rename = useRenameConversation();
  const archive = useArchiveConversation();
  const remove = useMutation({
    mutationFn: (id: string) => api(`/conversations/${id}`, undefined, "DELETE"),
    onSettled: () => queryClient.invalidateQueries({ queryKey: conversationsQueryKey }),
  });
  const row = (r: Recent) => {
    const c = r.chat;
    return (
    <li key={r.id} className="flex min-h-14 items-center gap-2 border-b last:border-b-0">
      {c && renaming === c.id ? (
        <RenameInput
          className="h-10 w-full rounded-md border bg-background px-3"
          initial={c.title}
          onDone={(title) => {
            setRenaming(null);
            if (title && title !== c.title) rename.mutate({ id: c.id, title });
          }}
        />
      ) : (
        <>
          <Link href={`/chat/${r.id}`} className={cn("flex min-w-0 flex-1 items-center gap-3 py-2.5", c?.archived ? "text-muted-foreground" : "font-medium")}>
            <Lines item={r} />
            <Mark item={r} />
            <span className="shrink-0 text-sm font-normal text-muted-foreground">{c?.kind === "main" && c.channel !== "web" ? `Also on ${c.channel === "whatsapp" ? "WhatsApp" : "Telegram"}` : dayText(r.at)}</span>
          </Link>
          {c && c.kind !== "main" && (
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="ghost" size="icon" className="size-10 text-muted-foreground" aria-label={`Options: ${c.title}`} />}>
                <MoreHorizontalIcon />
              </DropdownMenuTrigger>
              {/* no focus back to the trigger on close: it would steal focus from the rename box and end it at once */}
              <DropdownMenuContent align="end" className="w-40" finalFocus={false}>
                <DropdownMenuItem onClick={() => setRenaming(c.id)}>
                  <PencilIcon />
                  Rename
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => archive.mutate({ id: c.id, archived: !c.archived })}>
                  {c.archived ? <Undo2Icon /> : <EyeOffIcon />}
                  {c.archived ? "Show again" : "Hide"}
                </DropdownMenuItem>
                <DropdownMenuItem variant="destructive" onClick={() => confirm({ title: "Delete this chat?", description: <>&ldquo;{c.title}&rdquo; and all its messages will be permanently deleted.</>, onConfirm: () => remove.mutate(c.id) })}>
                  <Trash2Icon />
                  Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </>
      )}
    </li>
    );
  };
  return (
    <div className="under-tabs min-h-0 flex-1 overflow-y-auto">
      <header className="flex h-14 items-center px-3 md:absolute">
        <SidebarTrigger />
      </header>
      <div className="mx-auto grid w-full max-w-2xl grid-cols-[minmax(0,1fr)] gap-4 px-4 pb-4 md:pt-14">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-semibold">Chats and jobs</h1>
          <Button variant="outline" className="h-10" onClick={() => (newDraft(), router.push("/chat"))}>
            <PlusIcon />
            New chat
          </Button>
        </div>
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a chat or job" aria-label="Find a chat or job" className="h-11" />
        {q.trim() ? (
          <SearchResults query={q} onOpen={() => {}} />
        ) : (
          <div>
            <ul>
              {main && row(main)}
              {items.slice(0, shown).map(row)}
              {showHidden && hidden.map(row)}
            </ul>
            {items.length > shown && (
              <Button variant="ghost" className="text-muted-foreground" onClick={() => setShown(shown + 30)}>
                Show older
              </Button>
            )}
            {hidden.length > 0 && (
              <Button variant="ghost" className="text-muted-foreground" onClick={() => setShowHidden(!showHidden)}>
                {showHidden ? "Put away" : `Hidden (${hidden.length})`}
              </Button>
            )}
          </div>
        )}
      </div>
      {dialog}
    </div>
  );
}
