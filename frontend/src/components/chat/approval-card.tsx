"use client";

import { actionTitle, type Approval } from "@emplio/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, ChevronRightIcon, PaperclipIcon, XIcon } from "lucide-react";
import { createContext, useContext, useState } from "react";
import { ReplyContext } from "@/components/chat/ask-card";
import { AppLogo } from "@/components/chat/connect-card";
import { useConfirm } from "@/components/confirm";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { InputEditor, type Json } from "./input-editor";
import { api, approvalsQueryKey } from "@/lib/api";
import { haptic } from "@/lib/haptics";
import { Collapsible, CollapsibleContent } from "@/components/ui/collapsible";

const DONE: Record<NonNullable<Approval["decision"]>, string> = {
  once: "Allowed",
  always: "Always allowed",
  deny: "Denied",
  timeout: "Expired, not done",
  skipped: "Skipped, you replied instead",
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

export function Fields({ approval }: { approval: Approval }) {
  // which of Details (what it was asked with) and Output (what it gave back, once run) is open
  const [shownPart, setShownPart] = useState<"details" | "output" | null>(null);
  // the part last opened, still shown while it slides shut
  const [lastPart, setLastPart] = useState<"details" | "output">("details");
  const output = approval.result?.output;
  const [opened, setOpened] = useState<string[]>([]);
  // short ones first (to, subject, repo), so the whole ask reads at a glance and the long text comes last
  const shown = fields(approval.input)
    .slice(0, 8)
    .sort((a, b) => +long(a.v) - +long(b.v));
  return (
    <>
      {!!shown.length && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
          {shown.map(({ k, v, file }) => {
            const folded = long(v) && !opened.includes(k);
            return (
              <div key={k} className="contents">
                <dt className="text-muted-foreground">{k.replaceAll("_", " ")}</dt>
                <dd className="min-w-0 break-words whitespace-pre-wrap">
                  <div className={folded ? "line-clamp-4" : undefined}>
                    {file && <PaperclipIcon className="mr-1 inline size-3 align-[-2px]" />}
                    {v}
                  </div>
                  {long(v) && (
                    <Button
                      variant="link"
                      size="xs"
                      onClick={() => setOpened((o) => (folded ? [...o, k] : o.filter((x) => x !== k)))}
                      className="mt-0.5 h-auto p-0 text-muted-foreground hover:text-foreground"
                    >
                      {folded ? "Show all" : "Show less"}
                    </Button>
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      )}
      <div className="-ml-2 flex gap-1 self-start">
        {(["details", "output"] as const).map(
          (part) =>
            (part === "details" || output) && (
              <Button
                key={part}
                variant="ghost"
                size="xs"
                onClick={() => (setLastPart(part), setShownPart((p) => (p === part ? null : part)))}
                aria-expanded={shownPart === part}
                className="text-muted-foreground"
              >
                <ChevronRightIcon className={`size-3 transition-transform ${shownPart === part ? "rotate-90" : ""}`} /> {part === "details" ? "Details" : "Output"}
              </Button>
            ),
        )}
      </div>
      {/* closing, it keeps showing the part it had until it's shut */}
      <Collapsible open={!!shownPart}>
        <CollapsibleContent>
          <pre className="max-h-60 overflow-auto rounded-lg bg-muted p-2 text-xs whitespace-pre-wrap break-words">
            {(shownPart ?? lastPart) === "output" ? output : JSON.stringify(approval.input, null, 2)}
          </pre>
        </CollapsibleContent>
      </Collapsible>
    </>
  );
}

// An app action Emplio wants to run that sends or changes something, waiting for the person's tap. It sits just
// above the chat box (chat-view.tsx), not in the scroll, so it's in view whatever was written after it.
// inCall: on the call screen, which sits over the page's dialogs (z-[60], voice-call.tsx), so its own dialogs go above it
const ABOVE_CALL = "z-[70]";
export function ApprovalAsk({ approval, inCall }: { approval: Approval; inCall?: boolean }) {
  const queryClient = useQueryClient();
  // null: not editing; otherwise the whole input as it's being changed, in a dialog, sent with Allow
  const [draft, setDraft] = useState<Json | null>(null);
  const input = approval.input;
  const canEdit = !!approval.editable && !!input && typeof input === "object" && !Array.isArray(input) && Object.keys(input).length > 0;
  const answer = useMutation({
    mutationFn: ({ decision, edited }: { decision: "once" | "always" | "deny"; edited?: Json }) =>
      api(`/approvals/${approval.id}`, { decision, ...(edited !== undefined && decision !== "deny" && { input: edited }) }),
    onMutate: ({ decision }) => (setDraft(null), haptic(decision === "deny" ? "tap" : "success")),
    onSettled: () => queryClient.invalidateQueries({ queryKey: approvalsQueryKey }),
  });
  // "Always allow" turns this card off for good, so a misclick could let an email or payment go out unchecked (#209)
  const [confirmDialog, confirm] = useConfirm(inCall ? ABOVE_CALL : undefined);
  return (
    <Card size="sm" className="gap-3 px-3 shadow-lg animate-in fade-in duration-200">
      <div className="flex shrink-0 items-center gap-3">
        <AppLogo src={approval.logo} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{titleOf(approval)}</div>
          <div className="truncate text-xs text-muted-foreground">{approval.appName} · wants your OK</div>
        </div>
      </div>
      {/* the card shrinks to the room above the chat box: what it'll do scrolls, the buttons stay in view */}
      <div className="-mx-3 flex min-h-0 flex-col gap-3 overflow-y-auto overscroll-contain px-3">
        <Fields approval={approval} />
      </div>
      {answer.isPending || answer.isSuccess ? (
        <div className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
          <Spinner className="size-3" /> {answer.variables?.decision === "deny" ? "Denying…" : "Running…"}
        </div>
      ) : (
        <div className="flex shrink-0 flex-wrap items-center gap-2" data-tip="approve">
          <Button size="sm" onClick={() => answer.mutate({ decision: "once" })}>
            Allow
          </Button>
          {!approval.oneOff && (
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                confirm({
                  title: "Always allow this?",
                  description: `${titleOf(approval)} in ${approval.appName} will run without asking you from now on. You can undo this in Settings, under Always allowed.`,
                  action: "Confirm",
                  safe: true,
                  onConfirm: () => answer.mutate({ decision: "always" }),
                })
              }
            >
              Always allow
            </Button>
          )}
          {canEdit && (
            <Button size="sm" variant="ghost" onClick={() => setDraft(structuredClone(input) as Json)}>
              Edit
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => answer.mutate({ decision: "deny" })}>
            Deny
          </Button>
          {answer.error && <span className="w-full text-xs text-destructive">{answer.error.message}</span>}
        </div>
      )}
      {confirmDialog}
      <Dialog open={draft !== null} onOpenChange={(open) => !open && setDraft(null)}>
        <DialogContent className={`flex max-h-[85dvh] flex-col sm:max-w-lg ${inCall ? ABOVE_CALL : ""}`}>
          <DialogHeader>
            <DialogTitle>Edit before allowing</DialogTitle>
            <DialogDescription>
              {titleOf(approval)} in {approval.appName} runs with what you leave here.
            </DialogDescription>
          </DialogHeader>
          <div className="-mx-4 min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-1">
            {draft !== null && <InputEditor value={draft} onChange={setDraft} />}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button onClick={() => answer.mutate({ decision: "once", edited: draft! })}>Allow with changes</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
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
  const gone = now.expiresAt ? Date.parse(now.expiresAt) < Date.now() : !waiting;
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
              <Spinner className="size-3" /> Waiting for your OK
            </>
          ) : (
            <>
              {allowed && !failed ? <CheckIcon className="size-3.5" /> : <XIcon className="size-3.5" />}
              {failed ? "Allowed, but it failed" : `${DONE[approval.decision]}${approval.result?.ok ? ", done" : ""}`}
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
          <Fields approval={approval} />
        </div>
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}
