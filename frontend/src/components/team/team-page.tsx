"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AddMemberRequest, InviteMessage, TeamMember } from "@emplio/shared";
import { CheckIcon, CopyIcon, MoreHorizontalIcon } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList } from "@/components/ui/combobox";
import { useConfirm } from "@/components/confirm";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { usePhoneSignIn } from "@/components/phone-dialog";
import { PhoneInput, phoneProblem } from "@/components/phone-input";
import { Input } from "@/components/ui/input";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api, useMe } from "@/lib/api";
import { countryOf } from "@/lib/countries";
import Link from "next/link";

const teamQueryKey = ["team"];
const initials = (name: string) =>
  name
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
const ROLE_LABEL = { owner: "Owner", admin: "Admin", member: "Staff" } as const;

// Who does the work here: the people (the owner and admins can add people by number or email and send them the invite, change roles,
// set who reports to whom, optional, and remove them).
export function TeamPage() {
  const open = true;
  const { data: me } = useMe();
  const queryClient = useQueryClient();
  const team = useQuery({
    queryKey: teamQueryKey,
    queryFn: () => api<TeamMember[]>("/team"),
    enabled: open,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: teamQueryKey });

  const phoneOn = usePhoneSignIn();
  const [useEmail, setUseEmail] = useState(false);
  const byPhone = phoneOn && !useEmail;
  const [country, setCountry] = useState("IN");
  const [phone, setPhone] = useState("");
  const [checked, setChecked] = useState<string | null>(null);
  // whose invite message is open
  const [inviting, setInviting] = useState<TeamMember | null>(null);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const [admin, setAdmin] = useState(false);
  const add = useMutation({
    mutationFn: (body: AddMemberRequest) => api<TeamMember>("/team", body),
    onSuccess: (member) => {
      // someone who's on Emplio already is in without an invite
      if (!member.joined) setInviting(member);
      setPhone("");
      setEmail("");
      setName("");
      setTitle("");
      setAdmin(false);
      setAdding(false);
      void refresh();
    },
  });
  const change = useMutation({
    mutationFn: ({ id, role }: { id: string; role: "admin" | "member" }) => api(`/team/${id}`, { role }, "PATCH"),
    onSettled: refresh,
  });
  const lead = useMutation({
    mutationFn: ({ id, reportsTo }: { id: string; reportsTo: string | null }) => api(`/team/${id}`, { reportsTo }, "PATCH"),
    onSettled: refresh,
  });
  const retitle = useMutation({
    mutationFn: ({ id, title }: { id: string; title: string | null }) => api(`/team/${id}`, { title }, "PATCH"),
    onSettled: refresh,
  });
  const [titling, setTitling] = useState<string | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => api(`/team/${id}`, undefined, "DELETE"),
    onSettled: refresh,
  });

  const [confirmDialog, confirm] = useConfirm();
  const [adding, setAdding] = useState(false);
  // a big team: find people by name or email, and pick a manager by typing rather than from a long menu
  const [query, setQuery] = useState("");
  const [picking, setPicking] = useState<string | null>(null);
  const label = (m: TeamMember) => m.name ?? m.email;
  const q = query.trim().toLowerCase();
  const shown = (team.data ?? []).filter((m) => !q || `${m.name ?? ""} ${m.email}`.toLowerCase().includes(q));
  const myRole = me?.workspaces[0]?.role;
  const canManage = myRole === "owner" || myRole === "admin";

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div className="under-tabs min-h-0 flex-1 overflow-y-auto">
        <SidebarTrigger className="absolute top-3 left-3" />
        <div className="mx-auto grid w-full max-w-3xl grid-cols-[minmax(0,1fr)] gap-4 px-4 pt-2 pb-4 md:pt-14">
          <div className="flex items-center justify-between gap-3" data-tip="team-page" data-tip-side="bottom">
            <h1 className="text-2xl font-semibold">Team</h1>
            {canManage && (
              <Button variant="outline" className="h-10 px-4" onClick={() => setAdding(true)} data-tip="team-add" data-tip-side="bottom">
                Invite someone
              </Button>
            )}
          </div>
          {(team.data?.length ?? 0) > 12 && <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find someone" aria-label="Find someone" className="h-11" />}
              {team.isPending ? (
                <div className="grid gap-2">
                  {Array.from({ length: 3 }, (_, i) => (
                    <Skeleton key={i} className="h-14 w-full" />
                  ))}
                </div>
              ) : (
                <ul className="divide-y">
                  {q && !shown.length && <li className="px-4 py-3 text-sm text-muted-foreground">Nobody matches.</li>}
                  {shown.map((m) => (
                    <li key={m.id} className="py-3">
                      <div className="flex items-center gap-3">
                        <Person slug={m.slug}>
                        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
                          {initials(label(m))}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium">
                            {m.name ?? m.email}
                            {m.id === me?.user.id && <span className="font-normal text-muted-foreground"> (you)</span>}
                          </div>
                          <div className="truncate text-sm text-muted-foreground">
                            {[
                              !m.joined && "Not joined yet",
                              m.title ?? (m.name && m.email),
                              m.reportsTo &&
                                `reports to ${(() => {
                                  const l = team.data?.find((x) => x.id === m.reportsTo);
                                  return l ? label(l) : "someone";
                                })()}`,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </div>
                        </div>
                        </Person>
                        <Badge variant={m.role === "member" ? "outline" : "secondary"}>{ROLE_LABEL[m.role]}</Badge>
                        {canManage && m.role !== "owner" && m.id !== me?.user.id && (
                          <DropdownMenu>
                            <DropdownMenuTrigger
                              render={<Button variant="ghost" size="icon" className="size-10" aria-label={`Manage ${m.name ?? m.email}`} />}
                            >
                              <MoreHorizontalIcon />
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              {!m.joined && <DropdownMenuItem onClick={() => setInviting(m)}>Send invite message</DropdownMenuItem>}
                              <DropdownMenuItem
                                onClick={() =>
                                  change.mutate({
                                    id: m.id,
                                    role: m.role === "admin" ? "member" : "admin",
                                  })
                                }
                              >
                                {m.role === "admin" ? "Make staff" : "Make admin"}
                              </DropdownMenuItem>
                              <DropdownMenuItem onClick={() => setTitling(m.id)}>{m.title ? "Change job title" : "Set job title"}</DropdownMenuItem>
                              <DropdownMenuItem onClick={() => setPicking(m.id)}>
                                {m.reportsTo ? "Change who they report to" : "Set who they report to"}
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                variant="destructive"
                                onClick={() =>
                                  confirm({
                                    title: `Remove ${m.name ?? m.email}?`,
                                    description: "They lose access to Emplio and this business. You can invite them again later.",
                                    action: "Remove",
                                    onConfirm: () => remove.mutate(m.id),
                                  })
                                }
                              >
                                Remove from team
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        )}
                      </div>
                      {titling === m.id && (
                        <form
                          className="mt-3"
                          onSubmit={(e) => {
                            e.preventDefault();
                            const v = String(new FormData(e.currentTarget).get("title") ?? "").trim();
                            if (v !== (m.title ?? "")) retitle.mutate({ id: m.id, title: v || null });
                            setTitling(null);
                          }}
                        >
                          <Input autoFocus name="title" defaultValue={m.title ?? ""} placeholder={`${label(m)}'s job title, e.g. Senior accountant`} aria-label="Job title" onFocus={(e) => e.currentTarget.select()} onBlur={(e) => e.currentTarget.form?.requestSubmit()} onKeyDown={(e) => e.key === "Escape" && setTitling(null)} />
                        </form>
                      )}
                      {picking === m.id && (
                        <Combobox
                          items={[null, ...(team.data ?? []).filter((x) => x.id !== m.id)]}
                          value={team.data?.find((x) => x.id === m.reportsTo) ?? null}
                          itemToStringLabel={(x: TeamMember | null) => (x ? label(x) : "No one")}
                          isItemEqualToValue={(a: TeamMember | null, b: TeamMember | null) => a?.id === b?.id}
                          defaultOpen
                          onOpenChange={(open) => !open && setPicking(null)}
                          onValueChange={(x: TeamMember | null) => {
                            if ((x?.id ?? null) !== m.reportsTo) lead.mutate({ id: m.id, reportsTo: x?.id ?? null });
                            setPicking(null);
                          }}
                        >
                          <ComboboxInput autoFocus className="mt-3 w-full" placeholder={`Who does ${label(m)} report to?`} />
                          <ComboboxContent className="min-w-(--anchor-width)">
                            <ComboboxEmpty>Nobody matches.</ComboboxEmpty>
                            <ComboboxList>
                              {(x: TeamMember | null) => (
                                <ComboboxItem key={x?.id ?? "none"} value={x}>
                                  {x ? (
                                    <span className="grid">
                                      <span>{label(x)}</span>
                                      {x.name && <span className="text-xs text-muted-foreground">{x.email}</span>}
                                    </span>
                                  ) : (
                                    "No one"
                                  )}
                                </ComboboxItem>
                              )}
                            </ComboboxList>
                          </ComboboxContent>
                        </Combobox>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {lead.error && <p className="text-sm text-destructive">{lead.error.message}</p>}
        </div>
      </div>

      <Dialog open={adding} onOpenChange={(open) => (setAdding(open), setChecked(null), add.reset())}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Invite someone</DialogTitle>
            <DialogDescription>{byPhone ? "Next you get a message to send them on WhatsApp." : "They get an email to join. You also get a message to send them on WhatsApp."}</DialogDescription>
          </DialogHeader>
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              const problem = byPhone ? phoneProblem(country, phone) : null;
              setChecked(problem);
              if (problem) return;
              add.mutate({
                ...(byPhone ? { phone: `+${countryOf(country).dial}${phone}` } : { email }),
                name: name || undefined,
                title: title.trim() || undefined,
                role: admin ? "admin" : "member",
              });
            }}
          >
            {phoneOn && (
              <Tabs value={byPhone ? "phone" : "email"} onValueChange={(v) => (setUseEmail(v === "email"), setChecked(null), add.reset())}>
                <TabsList className="w-full">
                  <TabsTrigger value="phone">Phone number</TabsTrigger>
                  <TabsTrigger value="email">Email</TabsTrigger>
                </TabsList>
              </Tabs>
            )}
            <div className="grid gap-2">
              {byPhone ? (
                <PhoneInput id="invite-phone" country={country} setCountry={setCountry} value={phone} setValue={(v) => (setPhone(v), setChecked(null))} />
              ) : (
                <Input type="email" required placeholder="Email" aria-label="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
              )}
              <Input required={byPhone} placeholder="Full name" aria-label="Full name" value={name} onChange={(e) => setName(e.target.value)} />
              <Input placeholder="Job title (optional), e.g. Account manager" aria-label="Job title" value={title} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-sm text-muted-foreground">
                <input type="checkbox" checked={admin} onChange={(e) => setAdmin(e.target.checked)} />
                Admin (sees restricted files, can manage the team)
              </label>
              <Button type="submit" disabled={add.isPending}>
                Invite
              </Button>
            </div>
            {(checked ?? add.error) && <p className="text-sm text-destructive">{checked ?? add.error?.message}</p>}
          </form>
        </DialogContent>
      </Dialog>
      <Dialog open={!!inviting} onOpenChange={(open) => !open && setInviting(null)}>
        <DialogContent className="sm:max-w-md">{inviting && <InviteShare member={inviting} />}</DialogContent>
      </Dialog>
      {confirmDialog}
    </div>
  );
}

// The message that gets someone in, to send them on WhatsApp or paste anywhere (backend team.ts inviteMessage)
function InviteShare({ member }: { member: TeamMember }) {
  // a new link each time it's opened, so its 7 days start now
  const { data, error } = useQuery({ queryKey: [...teamQueryKey, "invite", member.id], queryFn: () => api<InviteMessage>(`/team/${member.id}/invite`), staleTime: 0, gcTime: 0, refetchOnWindowFocus: false });
  const [copied, setCopied] = useState(false);
  return (
    <>
      <DialogHeader>
        <DialogTitle>Send {(member.name ?? member.email).split(" ")[0]} this message</DialogTitle>
        <DialogDescription>They tap the link and they're in.</DialogDescription>
      </DialogHeader>
      {error ? (
        <p className="text-sm text-destructive">{error.message}</p>
      ) : !data ? (
        <Skeleton className="h-32 w-full" />
      ) : (
        <>
          <p className="rounded-lg border bg-muted/50 p-3 text-sm wrap-anywhere whitespace-pre-wrap">{data.text}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {/* with no number, WhatsApp asks who to send it to */}
            <Button nativeButton={false} className="h-11" render={<a href={`https://wa.me/${data.phone?.slice(1) ?? ""}?${new URLSearchParams({ text: data.text }).toString().replaceAll("+", "%20")}`} target="_blank" rel="noreferrer" />}>
              Send on WhatsApp
            </Button>
            <Button variant="outline" className="h-11" onClick={() => void navigator.clipboard.writeText(data.text).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))}>
              {copied ? <CheckIcon /> : <CopyIcon />} {copied ? "Copied" : "Copy message"}
            </Button>
          </div>
        </>
      )}
    </>
  );
}

// a person, opening their notes (company/team/<slug>/index.md: what they're good at, how they like to work)
function Person({ slug, children }: { slug: string | null; children: React.ReactNode }) {
  return slug ? (
    <Link
      href={`/knowledge?file=${encodeURIComponent(`company/team/${slug}/index.md`)}`}
      className="-my-1.5 -ml-2 flex min-w-0 flex-1 items-center gap-3 rounded-lg py-1.5 pr-0 pl-2 text-left hover:bg-muted"
    >
      {children}
    </Link>
  ) : (
    <div className="flex min-w-0 flex-1 items-center gap-3">{children}</div>
  );
}
