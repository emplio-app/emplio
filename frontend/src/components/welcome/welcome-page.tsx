"use client";

import { BUSINESS_KINDS, kindOf } from "@emplio/shared";
import { afterWelcome } from "@cloud/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  BriefcaseIcon,
  CalculatorIcon,
  CheckIcon,
  Code2Icon,
  LightbulbIcon,
  MegaphoneIcon,
  NewspaperIcon,
  PenToolIcon,
  RulerIcon,
  ScaleIcon,
  ServerIcon,
  StampIcon,
  UserSearchIcon,
  WalletIcon,
  type LucideIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { SAY_TEXT } from "@/components/chat/attachments";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { api, meQueryKey, useMe } from "@/lib/api";
import { cn } from "@/lib/utils";

// A new business's first minute (after signing up, or "New business"): what kind of work it does, then its name and
// the little else that matters (website, country). Nothing else is asked here: the first chat does the rest, starting
// as setup (backend setup.ts), and the kind picks the empty chat's starting jobs (first-run.tsx).

// the homepage's pages for each kind of business leave this, so the choice is already made (cloud landing.tsx)
export const KIND_HINT = "emplio-kind";

const ICONS: Record<string, LucideIcon> = {
  calculator: CalculatorIcon,
  megaphone: MegaphoneIcon,
  scale: ScaleIcon,
  lightbulb: LightbulbIcon,
  code: Code2Icon,
  "pen-tool": PenToolIcon,
  stamp: StampIcon,
  "user-search": UserSearchIcon,
  newspaper: NewspaperIcon,
  ruler: RulerIcon,
  server: ServerIcon,
  wallet: WalletIcon,
  briefcase: BriefcaseIcon,
};

// ponytail: a few countries
const COUNTRIES = ["India", "United States", "United Kingdom", "United Arab Emirates", "Singapore", "Australia", "Canada", "Other"];

const hinted = () => {
  try {
    return kindOf(localStorage.getItem(KIND_HINT))?.id ?? null;
  } catch {
    return null;
  }
};

export function WelcomePage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: me } = useMe();
  const business = me?.workspaces[0];
  const [kind, setKind] = useState<string | null>(() => business?.kind ?? hinted());
  const [step, setStep] = useState(0);
  const [name, setName] = useState<string | null>(null);
  const [website, setWebsite] = useState("");
  // the billing country is for good once paid: only assume India from an Indian clock, anyone else says
  const [country, setCountry] = useState(() => (/Kolkata|Calcutta/.test(Intl.DateTimeFormat().resolvedOptions().timeZone) ? "India" : "Other"));

  // a fresh signup's business is "<name>'s workspace": ask for the real name
  const shownName = name ?? (business?.name.endsWith("'s workspace") ? "" : (business?.name ?? ""));
  const picked = kindOf(kind);

  const finish = useMutation({
    mutationFn: async (skip?: boolean) => {
      const rename = shownName.trim() && shownName.trim() !== business!.name;
      if (!skip && (rename || kind)) await api(`/workspaces/${business!.id}`, { ...(rename && { name: shownName.trim() }), ...(kind && { kind }) }, "PATCH");
      await queryClient.invalidateQueries({ queryKey: meQueryKey });
      try {
        localStorage.removeItem(KIND_HINT);
      } catch {}
      if (!skip) {
        await api("/setup/redo", {});
        const facts = [
          picked && picked.id !== "other" && `We do ${picked.label.toLowerCase()} work for clients.`,
          website.trim() && `Our website: ${website.trim()}`,
          country !== "India" && `We're in ${country === "Other" ? "a country outside India (ask me which)" : country}.`,
        ].filter(Boolean);
        try {
          // a job picked on the homepage before signing up goes first; the setup is offered after it
          const job = sessionStorage.getItem(SAY_TEXT);
          sessionStorage.setItem(SAY_TEXT, job ? [job, ...facts].join("\n\n") : ["Let's do the setup.", ...facts].join("\n\n"));
        } catch {}
      }
      const chat = "/chat";
      router.replace((await afterWelcome(country, chat)) ?? chat);
    },
  });

  const choose = (id: string) => {
    setKind(id);
    // a moment to see the tick, then on
    setTimeout(() => setStep(1), 220);
  };

  return (
    <main className="relative flex min-h-dvh flex-col overflow-hidden bg-background pt-(--safe-top)">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[28rem] bg-[radial-gradient(60%_60%_at_50%_0%,color-mix(in_oklch,var(--primary)_12%,transparent),transparent)]" />
      <header className="relative flex items-center justify-between px-4 py-4 sm:px-8">
        <Logo />
        <Button variant="ghost" size="sm" className="text-muted-foreground" disabled={finish.isPending} onClick={() => finish.mutate(true)}>
          Skip for now
        </Button>
      </header>

      <div className="relative flex flex-1 justify-center px-4 pt-4 pb-12 sm:pt-[6vh]">
        <div className="w-full max-w-2xl">
          <div className="mx-auto mb-8 flex w-24 gap-1.5" aria-label={`Step ${step + 1} of 2`}>
            {[0, 1].map((i) => (
              <div key={i} className={cn("h-1 flex-1 rounded-full transition-colors duration-300", i <= step ? "bg-primary" : "bg-border")} />
            ))}
          </div>

          {step === 0 ? (
            <div key="kind" className="animate-in fade-in slide-in-from-bottom-2 duration-300">
              <h1 className="text-center font-heading text-3xl text-balance sm:text-4xl">What kind of work do you do?</h1>
              <p className="mt-2 text-center text-muted-foreground">Emplio sets itself up for it. You can change this later.</p>
              <div className="mt-8 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {BUSINESS_KINDS.filter((k) => k.id !== "other").map((k) => {
                  const Icon = ICONS[k.icon] ?? BriefcaseIcon;
                  const on = kind === k.id;
                  return (
                    <button
                      key={k.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => choose(k.id)}
                      className={cn(
                        "flex h-full flex-col items-start gap-3 rounded-2xl border bg-card p-4 text-left transition-all outline-none hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-[0.98]",
                        on && "border-primary bg-primary/5 shadow-md",
                      )}
                    >
                      <span className={cn("grid size-9 place-items-center rounded-xl bg-primary/10 text-primary transition-colors", on && "bg-primary text-primary-foreground")}>
                        {on ? <CheckIcon className="size-4" /> : <Icon className="size-4" />}
                      </span>
                      <span>
                        <span className="block text-sm font-medium">{k.label}</span>
                        <span className="mt-0.5 block text-xs text-muted-foreground">{k.hint}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="mt-6 text-center">
                <Button variant="ghost" className="text-muted-foreground" onClick={() => choose("other")}>
                  Something else
                  <ArrowRightIcon />
                </Button>
              </div>
            </div>
          ) : (
            <form
              key="details"
              className="mx-auto max-w-md animate-in fade-in slide-in-from-bottom-2 duration-300"
              onSubmit={(e) => {
                e.preventDefault();
                finish.mutate(false);
              }}
            >
              <h1 className="text-center font-heading text-3xl text-balance sm:text-4xl">Almost there</h1>
              <p className="mt-2 text-center text-muted-foreground">Emplio reads your website and asks the rest in chat.</p>
              <div className="mt-8 grid gap-4 rounded-2xl border bg-card p-5 shadow-xl shadow-primary/5 sm:p-6">
                {picked && (
                  <button type="button" onClick={() => setStep(0)} className="flex items-center gap-2.5 justify-self-start rounded-full border bg-muted/50 py-1 pr-3 pl-1 text-sm transition-colors hover:bg-muted">
                    <span className="grid size-6 place-items-center rounded-full bg-primary/10 text-primary">
                      {(() => {
                        const Icon = ICONS[picked.icon] ?? BriefcaseIcon;
                        return <Icon className="size-3.5" />;
                      })()}
                    </span>
                    {picked.label}
                    <span className="text-muted-foreground">· Change</span>
                  </button>
                )}
                <label className="grid gap-1.5 text-sm font-medium">
                  Business name
                  <Input autoFocus required value={shownName} onChange={(e) => setName(e.target.value)} maxLength={100} placeholder="Northwind Partners" />
                </label>
                <label className="grid gap-1.5 text-sm font-medium">
                  <span>
                    Website <span className="font-normal text-muted-foreground">(optional)</span>
                  </span>
                  <Input type="text" inputMode="url" value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="northwindpartners.com" />
                </label>
                <label className="grid gap-1.5 text-sm font-medium">
                  Country
                  <Select items={COUNTRIES.map((c) => ({ value: c, label: c }))} value={country} onValueChange={(v) => v && setCountry(v)}>
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="w-auto min-w-(--anchor-width)">
                      {COUNTRIES.map((c) => (
                        <SelectItem key={c} value={c}>
                          {c}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </label>
                {finish.error && <p className="text-sm text-destructive">{finish.error.message}</p>}
                <div className="mt-2 flex items-center gap-2">
                  <Button type="button" variant="ghost" disabled={finish.isPending} onClick={() => setStep(0)}>
                    <ArrowLeftIcon />
                    Back
                  </Button>
                  <Button type="submit" size="lg" className="ml-auto" disabled={finish.isPending || !shownName.trim()}>
                    {finish.isPending && <Spinner />}
                    Meet Emplio
                    {!finish.isPending && <ArrowRightIcon />}
                  </Button>
                </div>
              </div>
            </form>
          )}
        </div>
      </div>
    </main>
  );
}
