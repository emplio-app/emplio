"use client";

// Settings: one short page, each row saved as it's changed. Everything else has a default that suits most; the brief's
// times and the currency can be changed by asking Emplio (backend settings.ts).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BUSINESS_KINDS, type AllowedAction, type ClientDetail, type SettingsResponse } from "@emplio/shared";
import { DangerZone } from "@cloud/client";
import { useEffect, useState, type ReactNode } from "react";
import { ClientPicker as SearchPicker } from "@/components/clients/client-picker";
import { Facts } from "@/components/clients/parts";
import { PhoneDialog, usePhoneSignIn } from "@/components/phone-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { api, meQueryKey, useMe } from "@/lib/api";
import { setThemeChoice, themeChoice, type ThemeChoice } from "@/lib/theme";

const settingsQueryKey = ["settings"];

// at: the row they searched for, which it opens at (its id)
export function SettingsDialog({ open, onOpenChange, at }: { open: boolean; onOpenChange: (open: boolean) => void; at?: string }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* no box focused at first, unless it's the one they came for: on a phone that would open the keyboard */}
      <DialogContent initialFocus={() => (at && document.getElementById(at)) || false} className="flex max-h-[90dvh] flex-col gap-0 p-0 sm:max-w-lg">
        <DialogHeader className="border-b p-4 sm:px-6">
          <DialogTitle>Settings</DialogTitle>
        </DialogHeader>
        <div className="min-h-0 divide-y overflow-y-auto px-4 sm:px-6">
          <People />
          <Briefs />
          <Look />
          <MacFullAccess />
          <NeverAsks />
          <DangerZone />
        </div>
      </DialogContent>
    </Dialog>
  );
}

// wide: what's on the right is a box to type or pick in, under the words on a phone
function Row({ id, label, help, error, wide, children }: { id?: string; label: string; help?: string; error?: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={wide ? "grid gap-2 py-4 sm:grid-cols-2 sm:items-center sm:gap-6" : "flex items-center justify-between gap-4 py-4"}>
      <div className="grid min-w-0 gap-1">
        <Label htmlFor={id}>{label}</Label>
        {help && <p className="text-xs text-muted-foreground">{help}</p>}
        {error && <p className="text-xs text-destructive">{error}</p>}
      </div>
      {children}
    </div>
  );
}

// Saved on Enter or on leaving the box; emptied, it goes back to what it was.
function NameRow({ id, label, help, saved, save }: { id: string; label: string; help?: string; saved: string; save: (name: string) => Promise<unknown> }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(saved);
  const m = useMutation({ mutationFn: save, onSuccess: () => queryClient.invalidateQueries({ queryKey: meQueryKey }) });
  const done = () => {
    const next = name.trim();
    setName(next || saved);
    if (next && next !== saved) m.mutate(next);
  };
  return (
    <Row id={id} label={label} help={m.isPending ? "Saving…" : m.isSuccess ? "Saved" : help} error={m.error?.message} wide>
      <Input id={id} value={name} maxLength={100} onChange={(e) => setName(e.target.value)} onBlur={done} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
    </Row>
  );
}

// the person's name, and for the owner and admins the business's name and kind of work
function People() {
  const { data: me } = useMe();
  const business = me?.workspaces[0];
  if (!me) return null;
  return (
    <>
      <NameRow id="your-name" label="Your name" help={`You sign in with ${me.user.email}`} saved={me.user.name ?? ""} save={(name) => api("/me/name", { name })} />
      <PhoneRow />
      {business && business.role !== "member" && (
        <>
          <NameRow key={business.id} id="business-name" label="Business name" saved={business.name} save={(name) => api(`/workspaces/${business.id}`, { name }, "PATCH")} />
          <KindRow id={business.id} saved={business.kind} />
          <OwnFacts />
        </>
      )}
    </>
  );
}

// their mobile number, which signs them in too once confirmed
function PhoneRow() {
  const { data: me } = useMe();
  const on = usePhoneSignIn();
  const [open, setOpen] = useState(false);
  if (!on || !me) return null;
  const { phone, phoneConfirmed } = me.user;
  return (
    <Row label="Your phone number" help={!phone ? "Add it to sign in with it too." : phoneConfirmed ? phone : `${phone}, not confirmed yet`}>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        {!phone ? "Add" : phoneConfirmed ? "Change" : "Confirm"}
      </Button>
      <PhoneDialog open={open} onOpenChange={setOpen} />
    </Row>
  );
}

// what kind of business it is (shared kinds.ts): picked on the welcome page; picks the starting jobs Emplio offers
function KindRow({ id, saved }: { id: string; saved: string | null }) {
  const queryClient = useQueryClient();
  const m = useMutation({ mutationFn: (kind: string) => api(`/workspaces/${id}`, { kind }, "PATCH"), onSuccess: () => queryClient.invalidateQueries({ queryKey: meQueryKey }) });
  const items = BUSINESS_KINDS.map((k) => ({ value: k.id, label: k.label }));
  return (
    <Row id="business-kind" label="Kind of work" help="Its ready-made jobs show on Home." error={m.error?.message} wide>
      <SearchPicker id="business-kind" items={items} value={saved ?? ""} label="Kind of work" search="Search" empty="Nothing matches." onChange={(k) => k !== saved && m.mutate(k)} className="w-full" />
    </Row>
  );
}

// the business's own GST number, PAN and the like, as a client has them: for the jobs it does for itself
function OwnFacts() {
  const queryClient = useQueryClient();
  const queryKey = ["business-details"];
  const { data } = useQuery({ queryKey, queryFn: () => api<ClientDetail[]>("/business/details") });
  const save = useMutation({ mutationFn: (details: Record<string, string | null>) => api<ClientDetail[]>("/business/details", { details }, "PATCH"), onSuccess: (d) => queryClient.setQueryData(queryKey, d) });
  if (!data) return null;
  return (
    <div className="grid gap-2 py-4">
      <h3 className="text-sm font-medium">Business details</h3>
      <p className="text-xs text-muted-foreground">GST number, PAN and so on, for work Emplio does for your own firm.</p>
      {save.error && <p className="text-xs text-destructive">{save.error.message}</p>}
      <Facts facts={data} onSave={(d) => save.mutate(d)} />
    </div>
  );
}

const useSettings = () => useQuery({ queryKey: settingsQueryKey, queryFn: () => api<SettingsResponse>("/settings") });
function useSave() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) => api<SettingsResponse>("/settings", body, "PUT"),
    onSuccess: (data) => queryClient.setQueryData(settingsQueryKey, data),
  });
}

function Briefs() {
  const { data } = useSettings();
  const save = useSave();
  if (!data?.canEdit) return null;
  return (
    <Row id="setting-briefs" label="Morning brief and evening report" help="For everyone in the business. To change the times, ask Emplio." error={save.error?.message}>
      <Switch id="setting-briefs" checked={data.values.checkIns !== "off"} disabled={save.isPending} onCheckedChange={(on) => save.mutate({ checkIns: on ? null : "off" })} />
    </Row>
  );
}

const THEMES: { value: ThemeChoice; label: string }[] = [
  { value: "system", label: "Match this device" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

function Look() {
  const [choice, setChoice] = useState<ThemeChoice>(themeChoice);
  return (
    <Row id="setting-theme" label="Light or dark" wide>
      <Select
        items={THEMES}
        value={choice}
        onValueChange={(v) => {
          if (!v) return;
          setChoice(v);
          setThemeChoice(v);
        }}
      >
        <SelectTrigger id="setting-theme" className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="w-auto min-w-(--anchor-width)">
          {THEMES.map((t) => (
            <SelectItem key={t.value} value={t.value}>
              {t.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Row>
  );
}

// Only in the Mac app, just for that Mac: commands there run without the sandbox, so they can control other apps
// (Logic Pro, Mail) but also reach everything the person can. The app asks for a yes in its own dialog (desktop/src/main.js).
type FullAccess = { get(): Promise<boolean | null>; set(on: boolean): Promise<boolean | null> };
function MacFullAccess() {
  const desktop = typeof window === "undefined" ? undefined : (window as { emplioDesktop?: { platform?: string; fullAccess?: FullAccess } }).emplioDesktop;
  const access = desktop?.platform === "darwin" ? desktop.fullAccess : undefined;
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    void access?.get().then(setOn);
  }, [access]);
  if (!access || on === null) return null;
  return (
    <Row id="setting-full-access" label="Full access to this Mac" help="Off: Emplio works only in its own folder and can't control other apps. On: it can control apps like Logic Pro, and it can also read and change anything you can.">
      <Switch id="setting-full-access" checked={on} onCheckedChange={(next) => void access.set(next).then((v) => v !== null && setOn(v))} />
    </Row>
  );
}

// What Emplio does without asking: the app actions this person said "Always allow" to, and everything, in a business
// that picked "Just do it" while Settings offered it. Nothing here when there's nothing to undo.
function NeverAsks() {
  const queryClient = useQueryClient();
  const settings = useSettings().data;
  const save = useSave();
  const { data = [] } = useQuery({ queryKey: ["always-allowed"], queryFn: () => api<AllowedAction[]>("/approvals/always") });
  const remove = useMutation({
    mutationFn: (action: string) => api<AllowedAction[]>(`/approvals/always/${encodeURIComponent(action)}`, undefined, "DELETE"),
    onSuccess: (list) => queryClient.setQueryData(["always-allowed"], list),
  });
  const everything = settings?.values.approvals === "auto";
  if (!everything && !data.length) return null;
  const error = save.error ?? remove.error;
  return (
    <div className="grid gap-3 py-4">
      <h3 className="text-sm font-medium">Emplio does these without asking</h3>
      {error && <p className="text-xs text-destructive">{error.message}</p>}
      {everything && (
        <div className="flex items-center justify-between gap-3 text-sm">
          <span>Everything, for the whole business</span>
          {settings.canEdit && (
            <Button size="sm" variant="outline" disabled={save.isPending} onClick={() => save.mutate({ approvals: null })}>
              Ask me first
            </Button>
          )}
        </div>
      )}
      {data.map(({ action, title, appName }) => (
        <div key={action} className="flex items-center justify-between gap-3 text-sm">
          <div className="min-w-0" title={action}>
            <div className="truncate">{title}</div>
            <div className="truncate text-xs text-muted-foreground">{appName}</div>
          </div>
          <Button size="sm" variant="outline" disabled={remove.isPending} onClick={() => remove.mutate(action)}>
            Ask me first
          </Button>
        </div>
      ))}
    </div>
  );
}
