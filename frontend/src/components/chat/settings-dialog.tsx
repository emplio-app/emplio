"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  SETTING_FIELDS,
  SETTING_SECTIONS,
  type AllowedAction,
  type Settings,
  type SettingsResponse,
  type SetupStatus,
} from "@emplio/shared";
import { BellIcon, BrainIcon, Building2Icon, CalendarClockIcon, MessagesSquareIcon, MonitorIcon, SearchIcon, SunMoonIcon, UserIcon, XIcon } from "lucide-react";
import { BusinessTab, YouTab } from "@/components/chat/settings-people";
import { useRouter } from "next/navigation";
import { SeePlans } from "@cloud/client";
import { inApp } from "@/lib/save-file";
import { SAY_TEXT } from "@/components/chat/attachments";
import { useDraft } from "@/components/chat/draft";
import { Fragment, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { chime, doneSoundOn, setDoneSoundOn } from "@/lib/done-sound";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api } from "@/lib/api";
import { setThemeChoice, themeChoice, type ThemeChoice } from "@/lib/theme";

const settingsQueryKey = ["settings"];
type Field = (typeof SETTING_FIELDS)[number];
type Value = Settings[keyof Settings];
const ICONS = { work: BrainIcon, memory: MessagesSquareIcon, computer: MonitorIcon, schedule: CalendarClockIcon };
// The tabs run down the side on wide screens and across the top on a phone: there the line under the open one
// sits just above the row's bottom border (inside its p-2, which the sideways scroll clips to), not up the tab's right edge.
// A phone is too narrow for all seven: the row scrolls sideways.
const TAB =
  "h-9 px-1.5 text-xs sm:h-11 sm:flex-none sm:gap-2.5 sm:px-3 sm:text-base [&_svg]:max-sm:hidden sm:[&_svg:not([class*='size-'])]:size-[18px] max-sm:after:inset-x-0! max-sm:after:top-auto! max-sm:after:-bottom-2! max-sm:after:h-0.5! max-sm:after:w-auto!";

// what Quality shows once any model was picked by hand
const CUSTOM = "custom";

// a choice's options, plus the current value when it isn't one of them (a default set on the server)
const optionsOf = (f: Field & { type: "choice" }, value: Value) =>
  f.options.some((o) => o.value === value)
    ? f.options
    : [...f.options, { value: String(value), label: value === CUSTOM ? "Custom" : String(value) }];

const shown = (f: Field, v: Value) =>
  f.type === "toggle"
    ? v ? "On" : "Off"
    : f.type === "number"
      ? `${Number(v).toLocaleString()} ${f.unit}`
      : f.type === "choice"
        ? (optionsOf(f, v).find((o) => o.value === v)?.label ?? String(v))
        : String(v);

// what the window shows; the rest is Emplio's to change when asked
const FIELDS = SETTING_FIELDS.filter((f) => !("advanced" in f));
const SECTIONS = SETTING_SECTIONS.filter((s) => FIELDS.some((f) => f.section === s.key));
const MODEL_FIELDS = SETTING_FIELDS.filter((f) => f.type === "model");

// How the AI employee behaves, for the whole business, each setting with its default beside it.
// Everyone can look; the owner and admins can change. Applies from the next message.
export function SettingsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const settings = useQuery({
    queryKey: settingsQueryKey,
    queryFn: () => api<SettingsResponse>("/settings"),
    enabled: open,
  });
  // only what was edited and not saved yet; everything else shows as saved
  const [draft, setDraft] = useState<Partial<Record<string, Value>>>({});
  // Business, You and Appearance save on their own: the Save bar is for the agent's settings only
  const [tab, setTab] = useState<string>(SECTIONS[0]!.key);
  const agentTab = SECTIONS.some((s) => s.key === tab);

  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api<SettingsResponse>("/settings", body, "PUT"),
    onSuccess: (data) => {
      queryClient.setQueryData(settingsQueryKey, data);
      setDraft({});
    },
  });

  const data = settings.data;
  const changed = data
    ? SETTING_FIELDS.filter(
        (f) => f.key in draft && draft[f.key] !== data.values[f.key],
      )
    : [];

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setDraft({});
        onOpenChange(next);
      }}
    >
      <DialogContent className="flex h-[min(90dvh,40rem)] flex-col gap-0 p-0 sm:max-w-4xl">
        <DialogHeader className="border-b p-4 sm:px-6">
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription>
            {/* on a phone each tab's own line says who it's for; this one would be wrong on You and Appearance */}
            <span className="max-md:hidden">For everyone in the business. Changes apply from the next message.</span>
            {data && !data.canEdit &&
              " Only the owner or an admin can change these."}
          </DialogDescription>
        </DialogHeader>

        {settings.isPending && (
          <p className="p-6 text-sm text-muted-foreground">Loading…</p>
        )}
        {settings.error && (
          <p className="p-6 text-sm text-destructive">
            {settings.error.message}
          </p>
        )}
        {data && (
          <Tabs
            value={tab}
            onValueChange={(v) => setTab(String(v))}
            orientation="vertical"
            className="min-h-0 flex-1 flex-col gap-0 sm:flex-row"
          >
            <TabsList
              variant="line"
              className="w-full shrink-0 flex-row! justify-start! overflow-x-auto [scrollbar-width:none] border-b p-2 sm:h-auto! sm:overflow-visible sm:w-60 sm:flex-col! sm:justify-start sm:gap-1 sm:self-stretch sm:border-r sm:border-b-0 sm:p-3"
            >
              {SECTIONS.map((s) => {
                const Icon = ICONS[s.key];
                return (
                  <TabsTrigger
                    key={s.key}
                    value={s.key}
                    className={TAB}
                  >
                    <Icon />
                    {s.label}
                  </TabsTrigger>
                );
              })}
              <TabsTrigger value="business" className={TAB}>
                <Building2Icon />
                Business
              </TabsTrigger>
              <TabsTrigger value="you" className={TAB}>
                <UserIcon />
                You
              </TabsTrigger>
              <TabsTrigger
                value="appearance"
                className={TAB}
              >
                <SunMoonIcon />
                Appearance
              </TabsTrigger>
              <TabsTrigger value="notifications" className={TAB}>
                <BellIcon />
                Notifications
              </TabsTrigger>
            </TabsList>
            {SECTIONS.map((s) => (
              <TabsContent
                key={s.key}
                value={s.key}
                className="min-h-0 overflow-y-auto p-4 sm:p-6"
              >
                <h3 className="font-medium">{s.label}</h3>
                <p className="mb-4 text-sm text-muted-foreground">{s.help}</p>
                {/* the free trial runs the fast AI whatever Quality says (backend settingsFor) */}
                {/* the store apps never mention paid plans */}
                {data.modelLock && !inApp() && SETTING_FIELDS.some((f) => f.section === s.key && f.key === "modelSet") && (
                  <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-primary/20 bg-primary/5 p-3 text-sm">
                    <span className="min-w-0 flex-1">{data.modelLock}</span>
                    {data.canEdit && <SeePlans size="sm" label="See plans" />}
                  </div>
                )}
                {s.key === "work" && (
                  <>
                    <SetupCard canEdit={data.canEdit} onStarted={() => onOpenChange(false)} />
                    <ImportCard onStarted={() => onOpenChange(false)} />
                  </>
                )}
                <Card>
                  <CardContent className="grid gap-4">
                    {FIELDS.filter((f) => f.section === s.key).map((f, i) => (
                      <Fragment key={f.key}>
                        {i > 0 && <Separator />}
                        <SettingRow
                          field={f}
                          value={f.key === "modelSet" && MODEL_FIELDS.some((m) => (draft[m.key] ?? data.values[m.key]) !== "auto") ? CUSTOM : (draft[f.key] ?? data.values[f.key])}
                          fallback={data.defaults[f.key]}
                          disabled={!data.canEdit}
                          onChange={(v) =>
                            f.key === "modelSet"
                              // a Quality choice puts every model back on Auto, so it's what runs
                              ? v !== CUSTOM && setDraft((d) => ({ ...d, modelSet: v, ...Object.fromEntries(MODEL_FIELDS.map((m) => [m.key, "auto"])) }))
                              : setDraft((d) => ({ ...d, [f.key]: v }))
                          }
                        />
                      </Fragment>
                    ))}
                  </CardContent>
                </Card>
                {s.key === "work" && (
                  <>
                    <AlwaysAllowed />
                    <MacFullAccess />
                  </>
                )}
              </TabsContent>
            ))}
            <TabsContent value="business" className="min-h-0 overflow-y-auto p-4 sm:p-6">
              <BusinessTab />
            </TabsContent>
            <TabsContent value="you" className="min-h-0 overflow-y-auto p-4 sm:p-6">
              <YouTab />
            </TabsContent>
            <TabsContent value="appearance" className="min-h-0 overflow-y-auto p-4 sm:p-6">
              <Appearance />
            </TabsContent>
            <TabsContent value="notifications" className="min-h-0 overflow-y-auto p-4 sm:p-6">
              <Notifications />
            </TabsContent>
          </Tabs>
        )}

        {data?.canEdit && agentTab && (
          <DialogFooter className="m-0 flex-row items-center justify-end rounded-b-xl border-t p-4 sm:px-6">
            {save.error && (
              <p className="mr-auto text-sm text-destructive">
                {save.error.message}
              </p>
            )}
            <Button
              variant="ghost"
              disabled={!changed.length || save.isPending}
              onClick={() => setDraft({})}
            >
              Undo changes
            </Button>
            <Button
              disabled={!changed.length || save.isPending}
              onClick={() =>
                save.mutate(
                  Object.fromEntries(
                    changed.map((f) => [
                      f.key,
                      draft[f.key] === data.defaults[f.key] ? null : draft[f.key],
                    ]),
                  ),
                )
              }
            >
              {save.isPending
                ? "Saving…"
                : changed.length
                  ? `Save ${changed.length} change${changed.length > 1 ? "s" : ""}`
                  : "Save"}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

const THEMES: { value: ThemeChoice; label: string }[] = [
  { value: "system", label: "Match this device" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

// Just for this device and this person, so it applies right away, without Save.
function Appearance() {
  const [choice, setChoice] = useState<ThemeChoice>(themeChoice);
  return (
    <>
      <h3 className="font-medium">Appearance</h3>
      <p className="mb-4 text-sm text-muted-foreground">
        Just for you, on this device.
      </p>
      <Card>
        <CardContent className="grid gap-3 sm:grid-cols-[1fr_18rem] sm:gap-6">
          <div className="grid content-start gap-1">
            <Label htmlFor="setting-theme">Theme</Label>
            <p className="text-xs text-muted-foreground">
              &ldquo;Match this device&rdquo; follows your phone or computer.
            </p>
          </div>
          <div className="flex items-start sm:justify-end">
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
          </div>
        </CardContent>
      </Card>
    </>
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
    <Card className="mb-4">
      <CardContent className="grid gap-3 sm:grid-cols-[1fr_18rem] sm:gap-6">
        <div className="grid content-start gap-1">
          <Label htmlFor="setting-full-access">Full access to this Mac</Label>
          <p className="text-xs text-muted-foreground">
            Off: Emplio works only in its own folder and can&apos;t control other apps. On: it can control apps like Logic Pro, and it can also read and change anything you can. Only on this Mac.
          </p>
        </div>
        <div className="flex items-start sm:justify-end">
          <Switch id="setting-full-access" checked={on} onCheckedChange={(next) => void access.set(next).then((v) => v !== null && setOn(v))} />
        </div>
      </CardContent>
    </Card>
  );
}

// Just for this device, like Appearance. The notifications themselves are asked for in a bar (web-notifications.tsx).
function Notifications() {
  const [sound, setSound] = useState(doneSoundOn);
  return (
    <>
      <h3 className="font-medium">Notifications</h3>
      <p className="mb-4 text-sm text-muted-foreground">
        Just for you, on this device.
      </p>
      <Card>
        <CardContent className="grid gap-3 sm:grid-cols-[1fr_18rem] sm:gap-6">
          <div className="grid content-start gap-1">
            <Label htmlFor="setting-done-sound">Sound when work finishes</Label>
            <p className="text-xs text-muted-foreground">
              A short chime when a reply or job finishes while you&apos;re in another tab or app.
            </p>
          </div>
          <div className="flex items-start sm:justify-end">
            <Switch
              id="setting-done-sound"
              checked={sound}
              onCheckedChange={(on) => {
                setSound(on);
                setDoneSoundOn(on);
                if (on) chime();
              }}
            />
          </div>
        </CardContent>
      </Card>
    </>
  );
}

function SettingRow({
  field: f,
  value,
  fallback,
  disabled,
  onChange,
}: {
  field: Field;
  value: Value;
  fallback: Value;
  disabled: boolean;
  onChange: (value: Value) => void;
}) {
  const id = `setting-${f.key}`;
  return (
    <div className="grid gap-3 sm:grid-cols-[1fr_18rem] sm:gap-6">
      <div className="grid content-start gap-1">
        <Label htmlFor={id}>{f.label}</Label>
        <p className="text-xs text-muted-foreground">{f.help}</p>
        {value !== fallback && (
        <div className="flex h-6 items-center gap-1 text-xs text-muted-foreground">
          {(
            <>
              Default: {shown(f, fallback)}
              {!disabled && (
                <Button
                  variant="link"
                  size="xs"
                  className="px-1"
                  onClick={() => onChange(fallback)}
                >
                  Use default
                </Button>
              )}
            </>
          )}
        </div>
        )}
      </div>
      <div className="flex items-start sm:justify-end">
        {f.type === "toggle" ? (
          <Switch
            id={id}
            checked={Boolean(value)}
            disabled={disabled}
            onCheckedChange={onChange}
          />
        ) : f.type === "choice" ? (
          <div className="grid w-full gap-1.5">
            <Select
              items={optionsOf(f, value)}
              value={String(value)}
              disabled={disabled}
              onValueChange={(v) => v !== null && onChange(v)}
            >
              <SelectTrigger id={id} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="w-auto min-w-(--anchor-width)">
                {optionsOf(f, value).map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {/* what the picked one means */}
            {(() => {
              const picked = (f.options as readonly { value: string; hint?: string }[]).find((o) => o.value === value);
              return picked?.hint && <p className="px-1 text-xs text-muted-foreground">{picked.hint}</p>;
            })()}
          </div>
        ) : null}
      </div>
    </div>
  );
}

// App actions this person said "Always allow" to in a chat (their own list, whoever can edit the rest)
function AlwaysAllowed() {
  const queryClient = useQueryClient();
  const { data = [] } = useQuery({ queryKey: ["always-allowed"], queryFn: () => api<AllowedAction[]>("/approvals/always") });
  const remove = useMutation({
    mutationFn: (action: string) => api<AllowedAction[]>(`/approvals/always/${encodeURIComponent(action)}`, undefined, "DELETE"),
    onSuccess: (list) => queryClient.setQueryData(["always-allowed"], list),
  });
  const [filter, setFilter] = useState("");
  const q = filter.trim().toLowerCase();
  const shown = q ? data.filter((a) => `${a.title} ${a.appName} ${a.action}`.toLowerCase().includes(q)) : data;
  return (
    <>
      <h3 className="mt-6 font-medium">Always allowed</h3>
      <p className="mb-4 text-sm text-muted-foreground">
        Actions it no longer asks you about. Remove one and it asks again.
      </p>
      {data.length > 0 && (
        <InputGroup className="mb-3">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            aria-label="Search allowed actions"
            placeholder="Search allowed actions"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          {q && (
            <InputGroupAddon align="inline-end">
              <InputGroupText aria-live="polite">
                {shown.length} of {data.length}
              </InputGroupText>
              <InputGroupButton size="icon-xs" aria-label="Clear search" onClick={() => setFilter("")}>
                <XIcon />
              </InputGroupButton>
            </InputGroupAddon>
          )}
        </InputGroup>
      )}
      <Card>
        <CardContent className="grid gap-2">
          {!data.length ? (
            <p className="text-sm text-muted-foreground">None yet.</p>
          ) : !shown.length ? (
            <p className="text-sm text-muted-foreground">No allowed action matches.</p>
          ) : (
            shown.map(({ action, title, appName }) => (
              <div key={action} className="flex items-center justify-between gap-3 text-sm">
                <div className="min-w-0" title={action}>
                  <div className="truncate">{title}</div>
                  <div className="truncate text-xs text-muted-foreground">{appName}</div>
                </div>
                <Button size="sm" variant="ghost" disabled={remove.isPending} onClick={() => remove.mutate(action)}>
                  Remove
                </Button>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </>
  );
}

// Day-one setup (backend setup.ts): whether the AI employee has been briefed on the business and its job, and
// a button that opens a new chat to do it (or do it again, to add more).
function SetupCard({ canEdit, onStarted }: { canEdit: boolean; onStarted: () => void }) {
  const { newDraft } = useDraft();
  const router = useRouter();
  const status = useQuery({ queryKey: ["setup"], queryFn: () => api<SetupStatus>("/setup") });
  const start = useMutation({
    mutationFn: () => api<SetupStatus>("/setup/redo", {}),
    onSuccess: () => {
      onStarted();
      sessionStorage.setItem(SAY_TEXT, "Let's do the setup.");
      // always a new chat, so it picks this up even if an empty one is already open
      newDraft();
      router.push("/chat");
    },
  });
  const s = status.data;
  if (!s) return null;
  const when = s.at && new Date(s.at).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  return (
    <Card className="mb-4">
      <CardContent className="flex items-center gap-4">
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium">Brief Emplio</div>
          <p className="text-sm text-muted-foreground">
            {s.state === "done"
              ? `Done on ${when}. Run again to add or change anything.`
              : s.state === "skipped"
                ? "Skipped. A few minutes telling it about your business and its job."
                : "A few minutes telling it about your business and its job."}
          </p>
        </div>
        {canEdit && (
          <Button size="sm" variant={s.state === "done" ? "outline" : "default"} disabled={start.isPending} onClick={() => start.mutate()}>
            {s.state === "done" ? "Run again" : "Start"}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

// Bringing your own memory from ChatGPT, Claude, OpenClaw or Hermes (the /import page); for everyone, not just admins
function ImportCard({ onStarted }: { onStarted: () => void }) {
  const router = useRouter();
  return (
    <Card className="mb-4">
      <CardContent className="flex items-center gap-4">
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium">Bring your memory</div>
          <p className="text-sm text-muted-foreground">What ChatGPT, Claude, OpenClaw or Hermes knows about you and your work, and your old chats there.</p>
        </div>
        <Button size="sm" variant="outline" onClick={() => (onStarted(), router.push("/import"))}>
          Start
        </Button>
      </CardContent>
    </Card>
  );
}
