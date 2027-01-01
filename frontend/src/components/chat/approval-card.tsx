"use client";

import { actionTitle, type Approval } from "@emplio/shared";
import { CheckIcon, ChevronRightIcon, PaperclipIcon, XIcon } from "lucide-react";
import { createContext, useContext, useState } from "react";
import { ReplyContext } from "@/components/chat/ask-card";
import { AppLogo } from "@/components/chat/connect-card";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";

const DONE: Record<NonNullable<Approval["decision"]>, string> = {
  once: "Allowed",
  always: "Always allowed",
  deny: "Denied",
  timeout: "Expired, not done",
  skipped: "Skipped",
};

// a file the agent attaches, {"file": "/work/tmp/report.xlsx"} (integrations/index.ts): its name
const fileName = (v: unknown) =>
  v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).join() === "file" && typeof (v as { file: unknown }).file === "string"
    ? (v as { file: string }).file.split("/").pop()!
    : undefined;
// cards asked before actions had readable names carry the code name ("github.create_a_pull_request") as their title
export const titleOf = (a: Approval) => (a.title === a.action ? actionTitle(a.action) : a.title);
const simple = (v: unknown) => typeof v === "string" || typeof v === "number" || typeof v === "boolean";

// "to: priya@acme.com", the simple fields of the input, files as their names and lists of those joined; the rest
// is under Details. Any app, any action.
const fields = (input: unknown) =>
  Object.entries(input && typeof input === "object" ? input : {}).flatMap(([k, v]) => {
    const list = Array.isArray(v) ? v : [v];
    const files = list.map(fileName);
    if (list.length && files.every(Boolean)) return [{ k, v: files.join(", "), file: true }];
    if (list.length && list.every(simple)) return [{ k, v: list.join(", "), file: false }];
    return [];
  });

// This chat's cards as the server has them now (GET /conversations/:id/approvals), by id: each card's answer and
// how its action went. A reply only holds the card as it was asked.
export const ApprovalsContext = createContext<Map<string, Approval>>(new Map());
export const stillWaiting = (a: Approval) => !a.decision && (!a.expiresAt || Date.parse(a.expiresAt) > Date.now());

// a value past 4 lines (an email or PR body) shows its first 4, open on a tap
const long = (v: string) => v.length > 240 || v.split("\n").length > 4;

const label = (k: string) => k.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());

// What it was asked with, a line each. What doesn't fit on a line (a list of things, a nested form), and what it gave
// back once run, open under it
export function Fields({ approval }: { approval: Approval }) {
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState<string[]>([]);
  const output = approval.result?.output;
  const all = fields(approval.input);
  // short ones first (to, subject, repo), so the whole ask reads at a glance and the long text comes last
  const shown = all.slice(0, 8).sort((a, b) => +long(a.v) - +long(b.v));
  const hidden = Object.keys(approval.input && typeof approval.input === "object" ? approval.input : {}).length > shown.length;
  return (
    <>
      <dl className="shrink-0 divide-y rounded-xl border bg-background px-4 empty:hidden">
        {shown.map(({ k, v, file }) => {
          const short = v.length < 40 && !v.includes("\n");
          const folded = long(v) && !opened.includes(k);
          return (
            <div key={k} className={cn("py-3", short && "flex items-baseline justify-between gap-4")}>
              <dt className="shrink-0 text-muted-foreground">{label(k)}</dt>
              <dd className={cn("min-w-0 break-words", short ? "text-right font-semibold" : "mt-1 whitespace-pre-wrap")}>
                <div className={folded ? "line-clamp-4" : undefined}>
                  {file && <PaperclipIcon className="mr-1 inline size-4 align-[-2px]" />}
                  {v}
                </div>
                {folded && (
                  <Button variant="ghost" size="sm" onClick={() => setOpened([...opened, k])} className="-ml-2.5 h-9 text-muted-foreground">
                    Show all
                  </Button>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
      {(hidden || output) && (
        <Collapsible open={open} onOpenChange={setOpen} className="shrink-0">
          <CollapsibleTrigger render={<Button variant="ghost" size="sm" className="-ml-2 h-9 text-muted-foreground" />}>
            <ChevronRightIcon className={cn("transition-transform", open && "rotate-90")} /> See everything
          </CollapsibleTrigger>
          <CollapsibleContent>
            <pre className="max-h-60 overflow-auto rounded-xl bg-muted p-3 text-xs whitespace-pre-wrap break-words">{[JSON.stringify(approval.input, null, 2), output].filter(Boolean).join("\n\n")}</pre>
          </CollapsibleContent>
        </Collapsible>
      )}
    </>
  );
}

// The same card where it was asked, in the reply: one row with how it was answered and how the action went; open,
// what was sent. A card from before the server kept them has only what the reply saved: it counts as expired once
// its time is up or its reply ended (`waiting`), and as skipped when they wrote a message after it.
export function ApprovalCard({ approval: card, waiting }: { approval: Approval; waiting: boolean }) {
  const kept = useContext(ApprovalsContext).get(card.id);
  const repliedAfter = useContext(ReplyContext) !== undefined;
  const [open, setOpen] = useState(false);
  const now = kept ?? card;
  const gone = now.expiresAt ? Date.parse(now.expiresAt) < Date.now() : !kept && !waiting;
  const approval = now.decision ? now : !kept && repliedAfter ? { ...now, decision: "skipped" as const } : gone ? { ...now, decision: "timeout" as const } : now;
  const allowed = approval.decision === "once" || approval.decision === "always";
  const failed = allowed && approval.result?.ok === false;
  return (
    <div className="flex w-full max-w-md flex-col rounded-xl border bg-card text-sm">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full min-w-0 items-center gap-2 rounded-xl px-3 py-2 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        <AppLogo src={approval.logo} className="size-5" />
        <span className="min-w-0 flex-1 truncate text-xs font-medium">{titleOf(approval)}</span>
        <span className={`flex shrink-0 items-center gap-1 text-xs ${allowed && !failed ? "text-primary" : failed ? "text-destructive" : "text-muted-foreground"}`}>
          {!approval.decision ? (
            <>
              <Spinner className="size-3" /> {approval.box ? "Waiting for you" : "Waiting for your OK"}
            </>
          ) : (
            <>
              {allowed && !failed ? <CheckIcon className="size-3.5" /> : <XIcon className="size-3.5" />}
              {approval.box ? (failed ? "It didn't go in" : allowed ? (approval.box.old ? "Getting a new one" : "Typed in") : "Skipped") : failed ? "Allowed, but it failed" : `${DONE[approval.decision]}${approval.result?.ok ? ", done" : ""}`}
            </>
          )}
        </span>
        <ChevronRightIcon className={`size-3.5 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-90" : ""}`} />
      </button>
      <Collapsible open={open}>
        <CollapsibleContent>
        <div className="flex flex-col gap-3 border-t px-3 py-2.5">
          <div className="text-xs text-muted-foreground">{approval.appName}</div>
          {failed && approval.result?.text && <div className="text-xs break-words text-destructive">{approval.result.text}</div>}
          {/* a press on a site: the site's own words were for deciding, and it's decided */}
          {approval.decision && approval.action.startsWith("browser.") ? <div className="break-words">{titleOf(approval)}</div> : <Fields approval={approval} />}
        </div>
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}
