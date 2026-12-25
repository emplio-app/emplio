"use client";

// Small pieces shared by the client, contact and memory pages
import type { TeamMember } from "@emplio/shared";
import { useQuery } from "@tanstack/react-query";
import { LockIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Combobox, ComboboxChip, ComboboxChips, ComboboxChipsInput, ComboboxContent, ComboboxEmpty, ComboboxItem, ComboboxList, ComboboxValue, useComboboxAnchor } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { api, type Match, useMe, useSaved } from "@/lib/api";
import { cn } from "@/lib/utils";

// a field that looks like text until it's hovered or clicked
const QUIET = "h-8 min-w-0 border-transparent bg-transparent px-2 shadow-none hover:bg-muted focus-visible:border-input focus-visible:bg-background dark:bg-transparent dark:hover:bg-muted";

export const initials = (name: string) =>
  name
    .replace(/[^\p{L}\p{N} ]/gu, "")
    .split(" ")
    .filter(Boolean)
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase() || "?";

// a private record's notes are in restricted/ (owners' and admins')
export const notesFile = (kind: string, r: { slug: string; private?: boolean }) => `${r.private ? "restricted" : "company"}/${kind}/${r.slug}/index.md`;
export const useRole = () => {
  const { data: me } = useMe();
  // not while still loading: a member would see the owner's buttons for a moment
  const role = me?.workspaces[0]?.role;
  return { admin: !!role && role !== "member", owner: role === "owner" };
};
export const useTeam = () => useQuery({ queryKey: ["team"], queryFn: () => api<TeamMember[]>("/team") });

export function MatchNote({ match, kind, href, onForce, children }: { match: Match; kind: string; href: string; onForce: () => void; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg bg-warning/10 px-2.5 py-2 text-xs">
      <span className="min-w-0 flex-1 text-pretty">
        {match.archived ? (
          <>
            <span className="font-medium">{match.name}</span> is an archived {kind}.
          </>
        ) : (
          <>
            There&rsquo;s a {kind} called <span className="font-medium">{match.name}</span> already.
          </>
        )}
      </span>
      {children}
      <Button size="xs" variant="outline" nativeButton={false} render={<Link href={href} scroll={false} />}>
        Open {match.name}
      </Button>
      <Button size="xs" variant="ghost" onClick={onForce}>
        Add anyway
      </Button>
    </div>
  );
}

export function Named({ name, private: on }: { name: string; private?: boolean }) {
  return (
    <>
      {name}
      {on && <LockIcon aria-label="Private" className="ml-1.5 inline size-3.5 align-[-2px] text-muted-foreground" />}
    </>
  );
}

// Owners and admins: make a record theirs alone (private.ts: its notes move to restricted/)
// because: private with its client (that client's name), so only that client's switch shares it
export function PrivateSwitch({ on, what, because, onChange }: { on: boolean; what: string; because?: string | null; onChange: (on: boolean) => void }) {
  const { admin } = useRole();
  if (!admin) return null;
  return (
    <label className={cn("flex items-start gap-3 rounded-lg px-2 py-2", because ? "cursor-default" : "cursor-pointer hover:bg-muted/50")}>
      <Switch checked={on} disabled={!!because} onCheckedChange={onChange} className="mt-0.5" />
      <span className="grid gap-0.5">
        <span className="flex items-center gap-1.5 text-sm">
          <LockIcon className="size-3.5 text-muted-foreground" />
          Private
        </span>
        <span className="text-xs text-pretty text-muted-foreground">{because ? `Private because ${because} is. Share ${because} to share this too.` : what}</span>
      </span>
    </label>
  );
}

// Who looks after a client: type to find someone, pick as many as handle them, remove with the x.
export function HandlerPicker({
  clientName,
  team,
  value,
  disabled,
  onChange,
}: {
  clientName: string;
  team: TeamMember[];
  value: string[];
  disabled: boolean;
  onChange: (ids: string[]) => void;
}) {
  const anchor = useComboboxAnchor();
  const chosen = team.filter((m) => value.includes(m.id));
  return (
    <Combobox
      multiple
      autoHighlight
      items={team}
      value={chosen}
      onValueChange={(next: TeamMember[]) => onChange(next.map((m) => m.id))}
      itemToStringLabel={(m: TeamMember) => `${m.name ?? ""} ${m.email}`}
      isItemEqualToValue={(a: TeamMember, b: TeamMember) => a.id === b.id}
      disabled={disabled}
    >
      <ComboboxChips ref={anchor} className={cn(QUIET, "h-auto min-h-8 w-full px-1 focus-within:border-input")}>
        <ComboboxValue>
          {(picked: TeamMember[]) => (
            <>
              {picked.map((m) => (
                <ComboboxChip key={m.id}>{m.name ?? m.email}</ComboboxChip>
              ))}
              <ComboboxChipsInput aria-label={clientName === "this page" ? "Who else sees this page" : `Who looks after ${clientName}`} placeholder={picked.length ? "Add someone" : disabled ? "Nobody yet" : "Pick someone"} />
            </>
          )}
        </ComboboxValue>
      </ComboboxChips>
      <ComboboxContent anchor={anchor} className="min-w-(--anchor-width)">
        <ComboboxEmpty>Nobody on the team matches.</ComboboxEmpty>
        <ComboboxList>
          {(m: TeamMember) => (
            <ComboboxItem key={m.id} value={m}>
              <span className="grid min-w-0">
                <span className="truncate">{m.name ?? m.email}</span>
                <span className="truncate text-xs text-muted-foreground">{m.title ?? (m.name ? m.email : "")}</span>
              </span>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

// Facts kept on someone: a name and a value each, saved when left; emptied, it goes. A new one is typed at the foot.
export function Facts({ facts, onSave, disabled }: { facts: { key: string; name: string; value: string }[]; onSave: (d: Record<string, string | null>) => void; disabled?: boolean }) {
  return (
    <div className="grid gap-1">
      {facts.map((f) => (
        <Fact key={f.key} f={f} disabled={disabled} onSave={(v) => onSave({ [f.key]: v })} />
      ))}
      {!disabled && <AddFact onAdd={(name, value) => onSave({ [name]: value })} />}
    </div>
  );
}
function Fact({ f, onSave, disabled }: { f: { name: string; value: string }; onSave: (v: string | null) => void; disabled?: boolean }) {
  const [value, setValue] = useSaved(f.value);
  return (
    <label className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-center gap-2">
      <span className="truncate text-muted-foreground">{f.name}</span>
      <Input value={value} disabled={disabled} onChange={(e) => setValue(e.target.value)} onBlur={() => value.trim() !== f.value && onSave(value.trim() || null)} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} className={cn(QUIET, "h-10")} />
    </label>
  );
}
function AddFact({ onAdd }: { onAdd: (name: string, value: string) => void }) {
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  return (
    <form
      className="flex gap-2 pt-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim() || !value.trim()) return;
        onAdd(name.trim(), value.trim());
        setName("");
        setValue("");
      }}
    >
      <Input aria-label="Fact" placeholder="Fee" value={name} onChange={(e) => setName(e.target.value)} className="h-10 min-w-0 flex-2" />
      <Input aria-label="Value" placeholder="$1,200 a month" value={value} onChange={(e) => setValue(e.target.value)} className="h-10 min-w-0 flex-3" />
      <Button type="submit" variant="outline" className="h-10" disabled={!name.trim() || !value.trim()}>
        Add
      </Button>
    </form>
  );
}
