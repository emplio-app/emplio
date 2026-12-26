"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, ChevronDownIcon, MessagesSquareIcon, PlusIcon, SearchIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { SearchResults } from "@/components/chat/chat-search";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { api, meQueryKey, useConversations, useMe } from "@/lib/api";
import { isMenuPage } from "@/lib/menu";
import { cn } from "@/lib/utils";

// On a phone, over the pages in the menu itself: the business's name and search. The others show a way back instead.
export function FirmBar() {
  const pathname = usePathname();
  if (!isMenuPage(pathname)) return null;
  return (
    <header className="flex h-12 shrink-0 items-center justify-between gap-2 px-2 md:hidden">
      <FirmSwitch />
      <div className="flex shrink-0">
        {pathname === "/home" && <ChatsButton />}
        <SearchButton />
      </div>
    </header>
  );
}

// on Home, which has no round chat button: the way back to past chats, with a dot when one has something new
function ChatsButton() {
  const unread = useConversations().data?.some((c) => c.unread && !c.archived);
  return (
    <Button variant="ghost" size="icon" className="relative size-10 text-muted-foreground" aria-label={unread ? "Chats, new message" : "Chats"} nativeButton={false} render={<Link href="/chats" />}>
      <MessagesSquareIcon className="size-5" />
      {unread && <span className="absolute top-1.5 right-1.5 size-2.5 rounded-full border-2 border-background bg-warning" />}
    </Button>
  );
}

// which business is open: its name, and a tap to go to another
export function FirmSwitch({ className }: { className?: string }) {
  const { data: me } = useMe();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const open = useMutation({
    mutationFn: (id: string) => api(`/workspaces/${id}/open`, {}),
    // everything on screen belongs to the business that was open
    onSuccess: async () => {
      await queryClient.resetQueries();
      router.push("/home");
    },
  });
  if (!me) return null;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" className={cn("h-10 min-w-0 shrink justify-start gap-1.5 px-2 text-base font-semibold", className)} aria-label="Switch business" />}>
          <span className="truncate">{me.workspaces[0]?.name}</span>
          <ChevronDownIcon className="text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-auto max-w-72 min-w-56">
          {me.workspaces.map((w, i) => (
            <DropdownMenuItem key={w.id} className="min-h-10" onClick={() => i > 0 && open.mutate(w.id)} disabled={open.isPending}>
              <span className="truncate">{w.name}</span>
              {i === 0 && <CheckIcon className="ml-auto" />}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem className="min-h-10" onClick={() => setAdding(true)}>
            <PlusIcon />
            New business
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <NewBusinessDialog
        open={adding}
        onOpenChange={setAdding}
        onCreated={async () => {
          // the new business first (the welcome page renames it), then straight there; the rest reloads meanwhile
          await queryClient.refetchQueries({ queryKey: meQueryKey });
          router.push("/welcome");
          void queryClient.resetQueries();
        }}
      />
    </>
  );
}

export function SearchButton() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const change = (o: boolean) => (setOpen(o), o || setQ(""));
  return (
    <>
      <Button variant="ghost" size="icon" className="size-10 shrink-0 text-muted-foreground" aria-label="Search everything" onClick={() => change(true)}>
        <SearchIcon className="size-5" />
      </Button>
      <Dialog open={open} onOpenChange={change}>
        <DialogContent showCloseButton={false} className="top-[12dvh] flex max-h-[70dvh] translate-y-0 flex-col gap-0 p-0 sm:max-w-lg">
          <DialogTitle className="sr-only">Search</DialogTitle>
          <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search clients and chats" aria-label="Search clients and chats" className="h-12 rounded-b-none border-0 border-b px-4 text-base shadow-none focus-visible:ring-0" />
          <div className="min-h-0 overflow-y-auto">
            <SearchResults query={q} onOpen={() => change(false)} />
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function NewBusinessDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: () => Promise<void>;
}) {
  const [name, setName] = useState("");
  const create = useMutation({
    mutationFn: () => api("/workspaces", { name }),
    onSuccess: async () => {
      onOpenChange(false);
      setName("");
      await onCreated();
    },
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>New business</DialogTitle>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) create.mutate();
          }}
        >
          <Input
            autoFocus
            placeholder="Business name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={100}
          />
          {create.error && (
            <p className="text-sm text-destructive">{create.error.message}</p>
          )}
          <DialogFooter>
            <Button type="submit" disabled={!name.trim() || create.isPending}>
              {create.isPending ? <Spinner /> : "Create"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
