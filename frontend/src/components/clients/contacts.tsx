"use client";

// People at clients: the list of everyone, and one person's panel, opened over any page (?open=contacts/emma-brooks)
import type { Contact, ContactInput } from "@emplio/shared";
import { useQueryClient } from "@tanstack/react-query";
import { MailIcon, PhoneIcon, PlusIcon, Trash2Icon, XIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { PageAsk } from "@/components/chat/composer";
import { ClientPicker } from "@/components/clients/client-picker";
import { useConfirm } from "@/components/confirm";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { api, matchIn, recordsQueryKey, useClients, useContacts, useRecord, useSaveRecord, useSaved } from "@/lib/api";
import { Facts, initials, MatchNote, Named, notesFile, PrivateSwitch, useRole } from "./parts";

export function useOpen() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  return {
    open: params.get("open"),
    show: (path: string) => router.push(`${pathname}?open=${encodeURIComponent(path)}`, { scroll: false }),
    close: () => {
      const rest = new URLSearchParams(params);
      rest.delete("open");
      router.replace(rest.size ? `${pathname}?${rest}` : pathname, { scroll: false });
    },
  };
}

export function PersonRow({ c, about }: { c: Contact; about: string }) {
  const { show } = useOpen();
  return (
    <button type="button" onClick={() => show(`contacts/${c.slug}`)} className="flex min-h-14 w-full cursor-pointer items-center gap-3 border-b py-2 text-left last:border-b-0">
      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary/10 text-xs font-semibold text-primary" aria-hidden>
        {initials(c.name)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">
          <Named name={c.name} private={c.private} />
        </span>
        {about && <span className="block truncate text-sm text-muted-foreground">{about}</span>}
      </span>
    </button>
  );
}

// A new person: a name, and how to reach them. client: at that one
export function AddPerson({ client, onDone }: { client?: { slug: string; name: string }; onDone: () => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const add = useSaveRecord((force: boolean) => api<Contact>("/contacts", { name, email: email.trim() || null, clients: client ? [{ client: client.slug, role: null }] : [], force }), { silent: true, done: onDone });
  // the one already there: linked to this client too
  const link = useSaveRecord(
    async (slug: string) => {
      const { contact } = await api<{ contact: Contact }>(`/contacts/${slug}`);
      return api<Contact>(`/contacts/${slug}`, { clients: [...contact.clients.map((x) => ({ client: x.slug, role: x.role })), { client: client!.slug, role: null }], updatedAt: contact.updatedAt }, "PATCH");
    },
    { done: onDone },
  );
  const match = matchIn(add.error);
  return (
    <form
      className="grid gap-2 py-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) add.mutate(false);
      }}
      onKeyDown={(e) => e.key === "Escape" && onDone()}
    >
      <Input autoFocus aria-label="Name" placeholder="Name" value={name} onChange={(e) => (setName(e.target.value), add.reset())} className="h-11" />
      <Input aria-label="Email" placeholder="Email" type="email" value={email} onChange={(e) => (setEmail(e.target.value), add.reset())} className="h-11" />
      {match ? (
        <MatchNote match={match} kind="contact" href={`?open=${encodeURIComponent(`contacts/${match.slug}`)}`} onForce={() => add.mutate(true)}>
          {client && !match.archived && (
            <Button size="xs" onClick={() => link.mutate(match.slug)}>
              Link to {client.name}
            </Button>
          )}
        </MatchNote>
      ) : (
        add.error && <p className="text-sm text-destructive">{add.error.message}</p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" className="h-10" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" className="h-10" disabled={!name.trim() || add.isPending}>
          Add
        </Button>
      </div>
    </form>
  );
}

export function ContactsPage() {
  const contacts = useContacts();
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const all = contacts.data ?? [];
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = all.filter((c) => words.every((w) => [c.name, c.email, c.phone, c.org, ...c.clients.map((x) => x.name)].join(" ").toLowerCase().includes(w)));
  return (
    <div className="under-tabs relative min-h-0 flex-1 overflow-y-auto">
      <SidebarTrigger className="absolute top-3 left-3" />
      <div className="mx-auto grid w-full max-w-3xl grid-cols-[minmax(0,1fr)] gap-4 px-4 pt-2 pb-4 md:pt-14">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold">Contacts</h1>
          {!adding && (
            <Button variant="outline" className="h-10 px-4" onClick={() => setAdding(true)}>
              Add
            </Button>
          )}
        </div>
        {adding && <AddPerson onDone={() => setAdding(false)} />}
        {all.length > 12 && <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find someone" aria-label="Find someone" className="h-11" />}
        {contacts.isPending ? (
          <Skeleton className="h-40" />
        ) : shown.length ? (
          <div>
            {shown.map((c) => (
              <PersonRow key={c.id} c={c} about={[c.clients.map((x) => x.name).join(", ") || c.org, c.email ?? c.phone].filter(Boolean).join(" · ")} />
            ))}
          </div>
        ) : (
          <p className="py-14 text-center text-sm text-muted-foreground">{all.length ? "Nobody by that name." : "Nobody yet. Emplio adds people as they write in."}</p>
        )}
      </div>
      <ContactSheet />
    </div>
  );
}

export function ContactSheet() {
  const { open, close } = useOpen();
  const slug = open?.startsWith("contacts/") ? open.slice("contacts/".length) : "";
  return (
    <Sheet open={!!slug} onOpenChange={(o) => !o && close()}>
      <SheetContent className="w-full gap-0 overflow-x-hidden sm:max-w-md">{slug && <ContactPanel key={slug} slug={slug} onGone={close} />}</SheetContent>
    </Sheet>
  );
}

// text saved when the box is left (Enter too)
function Text({ label, value, onSave, type = "text" }: { label: string; value: string | null; onSave: (v: string | null) => void; type?: string }) {
  const [v, setV] = useSaved(value ?? "");
  return (
    <label className="grid gap-1.5">
      <span className="text-sm font-medium">{label}</span>
      <Input type={type} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => v.trim() !== (value ?? "") && onSave(v.trim() || null)} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} className="h-11" />
    </label>
  );
}

function ContactPanel({ slug, onGone }: { slug: string; onGone: () => void }) {
  const q = useRecord<{ contact: Contact }>("contacts", slug);
  const { admin } = useRole();
  const clients = useClients().data ?? [];
  const qc = useQueryClient();
  // kept after saving (the answer has its new updatedAt), so a second change right after isn't refused as stale
  const keep = (contact: Contact) => qc.setQueryData([...recordsQueryKey, "contacts", "one", slug], (old: Record<string, unknown> | undefined) => old && { ...old, contact });
  const c = q.data?.contact;
  const save = useSaveRecord((body: ContactInput) => api<Contact>(`/contacts/${slug}`, { ...body, updatedAt: c!.updatedAt }, "PATCH"), { done: keep });
  const remove = useSaveRecord(() => api<Contact>(`/contacts/${slug}/archive`, {}), { done: (out) => (onGone(), toast(`${out.name} removed`, { action: { label: "Undo", onClick: () => restore.mutate(undefined) } })) });
  const restore = useSaveRecord(() => api<Contact>(`/contacts/${slug}/restore`, {}));
  const [linking, setLinking] = useState(false);
  const [dialog, confirm] = useConfirm();
  if (!c)
    return (
      <div className="grid gap-3 p-4 pt-12">
        <SheetTitle className="sr-only">Person</SheetTitle>
        {q.isPending ? <Skeleton className="h-12 w-2/3" /> : <p className="text-sm text-muted-foreground">This isn&rsquo;t there any more.</p>}
      </div>
    );
  const links = c.clients.map((x) => ({ client: x.slug, role: x.role }));
  return (
    <>
      <SheetHeader className="border-b pr-12">
        <SheetTitle className="truncate text-lg font-semibold">{c.name}</SheetTitle>
      </SheetHeader>
      <div className="grid flex-1 content-start gap-4 overflow-y-auto p-4">
        {(c.phone || c.email) && (
          <div className="flex gap-2">
            {c.phone && (
              <Button variant="outline" className="h-11 flex-1" nativeButton={false} render={<a href={`tel:${c.phone}`} />}>
                <PhoneIcon /> Call
              </Button>
            )}
            {c.email && (
              <Button variant="outline" className="h-11 flex-1" nativeButton={false} render={<a href={`mailto:${c.email}`} />}>
                <MailIcon /> Email
              </Button>
            )}
          </div>
        )}
        <Text label="Name" value={c.name} onSave={(name) => name && save.mutate({ name })} />
        <Text label="Phone" type="tel" value={c.phone} onSave={(phone) => save.mutate({ phone })} />
        <Text label="Email" type="email" value={c.email} onSave={(email) => save.mutate({ email })} />
        <Text label="Job title" value={c.title} onSave={(title) => save.mutate({ title })} />
        <div className="grid gap-1">
          <Label>At</Label>
          {c.clients.map((x) => (
            <div key={x.id} className="flex min-h-11 items-center gap-2">
              <Link href={`/clients/${x.slug}`} className="min-w-0 flex-1 truncate hover:underline">
                {x.name}
                {x.role && <span className="text-muted-foreground"> · {x.role}</span>}
              </Link>
              <Button variant="ghost" size="icon" className="size-10 text-muted-foreground" aria-label={`Not at ${x.name}`} onClick={() => save.mutate({ clients: links.filter((l) => l.client !== x.slug) })}>
                <XIcon />
              </Button>
            </div>
          ))}
          {linking ? (
            <ClientPicker
              items={[{ value: "", label: "Pick a client" }, ...clients.filter((x) => !c.clients.some((l) => l.id === x.id)).map((x) => ({ value: x.slug, label: x.name }))]}
              value=""
              label="Add a client"
              defaultOpen
              onClose={() => setLinking(false)}
              onChange={(client) => (client && save.mutate({ clients: [...links, { client, role: null }] }), setLinking(false))}
              className="h-11 w-full"
            />
          ) : (
            <Button variant="ghost" className="-ml-2.5 h-10 justify-self-start text-muted-foreground" onClick={() => setLinking(true)}>
              <PlusIcon />
              Add a client
            </Button>
          )}
        </div>
        <div className="grid gap-1 text-sm">
          <Label>Facts</Label>
          <Facts facts={c.details} onSave={(details) => save.mutate({ details })} />
        </div>
        <PrivateSwitch on={c.private} because={c.privateBecause} what="Only owners, admins and the people on their clients see this person." onChange={(on) => save.mutate({ private: on })} />
      </div>
      {admin && (
        <SheetFooter className="border-t">
          <Button
            variant="ghost"
            className="h-10 justify-self-start text-muted-foreground hover:text-destructive"
            onClick={() => confirm({ title: `Remove ${c.name}?`, description: "They leave your lists. Nothing written with them is lost.", action: "Remove", onConfirm: () => remove.mutate(undefined) })}
          >
            <Trash2Icon />
            Remove
          </Button>
        </SheetFooter>
      )}
      <PageAsk sheet open={{ kind: "contact", title: c.name, ref: notesFile("contacts", c) }} />
      {dialog}
    </>
  );
}
