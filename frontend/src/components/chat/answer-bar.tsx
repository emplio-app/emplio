"use client";

import type { Approval, AskCard as Ask, NextStep } from "@emplio/shared";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowUpIcon, CheckIcon, ChevronLeftIcon, ChevronRightIcon, CommandIcon, CornerDownLeftIcon, PencilIcon, SparklesIcon, XIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Fields, titleOf } from "@/components/chat/approval-card";
import { AppLogo } from "@/components/chat/connect-card";
import { InputEditor, type Json } from "@/components/chat/input-editor";
import { VoiceInput } from "@/components/chat/voice-input";
import { useConfirm } from "@/components/confirm";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { api, approvalsQueryKey } from "@/lib/api";
import { haptic } from "@/lib/haptics";
import { wordDiff } from "@/lib/word-diff";

// What's waiting on the person in this chat, one thing at a time, in one place just above the chat box: an app action
// waiting for their OK (approvals.ts), Emplio's question (emplio ask) and the next step after a reply (next-step.ts).
// The buttons always sit here, at the thumb, so they never move as the chat scrolls.
export type BarItem =
  | { kind: "approval"; key: string; approval: Approval }
  // from: the agent asking, when it isn't Emplio; reply: where its answer goes (an agent's own chat), else the chat
  | { kind: "ask"; key: string; cards: Ask[]; from?: string; reply?: (text: string) => void }
  | { kind: "next"; key: string; card: NextStep };

// Places with their own Enter or typing (a dialog, a field other than the chat box): Cmd/Ctrl+Enter there isn't for the bar
const NOT_FOR_THE_BAR = '[role="dialog"], [role="alertdialog"], input, textarea:not([name="message"]), [contenteditable="true"]';

// the verb on the main button: "Send email" sends, "Create invoice" creates; anything else is allowed
const VERBS = /^(send|post|reply|create|delete|update|pay|publish|share|book|cancel|remove|add|invite|merge|archive|schedule|submit|refund|upload|move|close|forward)$/i;
const verbOf = (a: Approval) => {
  const first = titleOf(a).split(" ")[0] ?? "";
  return VERBS.test(first) ? first[0]!.toUpperCase() + first.slice(1).toLowerCase() : "Allow";
};

// A draft as they're fixing it by hand: the words, and for an email who it's to and its subject
export type Edit = { body: string; to?: string; subject?: string };

// the parts of an action's input that make it a message to read: who it's to, its subject and its words
const BODY = ["body", "text", "message", "content", "body_text", "html_body", "html", "comment", "caption", "description", "note"];
const TO = ["to", "recipient", "recipients", "to_email", "recipient_email", "recipient_emails", "to_emails", "email", "phone", "number", "chat", "channel", "contact", "customer"];
const SUBJECT = ["subject", "title", "name"];
// the first of these fields with something in it: its name, its value as text, and whether it was a list
const fieldOf = (input: unknown, keys: string[]) => {
  if (!input || typeof input !== "object") return undefined;
  for (const k of keys) {
    const v = (input as Record<string, unknown>)[k];
    const list = Array.isArray(v) && v.every((x) => typeof x === "string");
    const s = list ? v.join(", ") : typeof v === "string" || typeof v === "number" ? String(v) : "";
    if (s.trim()) return { key: k, value: s.trim(), list };
  }
};
const plain = (s: string) => s.replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").trim();
// key: which field holds the words (where an edit goes back); chat: a chat message (WhatsApp, Slack…), shown as a bubble
export const draftOf = (input: unknown, app = "") => {
  const key = BODY.find((k) => typeof (input as Record<string, unknown> | null)?.[k] === "string" && ((input as Record<string, string>)[k] ?? "").trim());
  const raw = key ? (input as Record<string, string>)[key]! : "";
  const to = fieldOf(input, TO);
  const subject = fieldOf(input, SUBJECT);
  // a short body is still a message when it has someone to go to or a subject ("test" to yourself)
  if (!raw.trim() || (raw.trim().length <= 15 && !to && !subject)) return undefined;
  return { to: to?.value, subject: subject?.value, body: plain(raw), key: key!, toField: to, subjectField: subject, html: /html/.test(key!) || /<[a-z][^>]*>/i.test(raw), chat: CHAT.test(app) };
};
const CHAT = /whatsapp|telegram|slack|sms|teams|discord|messenger|instagram/i;

// The last version of a draft that was sent back for changes, by what it is and who it's for, so the new version
// can show what changed. ponytail: kept for this page only; a reload starts fresh
const before = new Map<string, string>();

// one line for a waiting item, in the list under the one showing
const lineOf = (i: BarItem) =>
  i.kind === "approval" ? `${titleOf(i.approval)} · ${i.approval.appName}` : i.kind === "ask" ? (i.from ? `${i.from}: ` : "") + i.cards[0]!.question : i.card.question;

// quick changes for words someone will read; anything else is changed by saying what
const WORDING = ["Shorter", "Warmer", "More formal"];

// The card Change was tapped on in the call: the chat's bar opens it ready to type in (the call is minimized to show it)
export const changeFirst = { key: "" };

export function AnswerBar({
  items,
  send,
  onNext,
  onCloseNext,
  onRoom,
  onChange,
  above,
  className,
}: {
  items: BarItem[];
  // a message from the person, as if typed (queued while a reply runs)
  send: (text: string) => void;
  onNext: (button: string, question: string) => void;
  onCloseNext: () => void;
  // the height it takes over the chat, so the end of the reply isn't hidden under it
  onRoom: (px: number) => void;
  // Change on an Allow card goes here instead of opening the box in the bar (the call: to the chat, to type)
  onChange?: (approval: Approval) => void;
  // classes for its dialogs, to sit above something over the page (the call, z-[60])
  above?: string;
  className?: string;
}) {
  const queryClient = useQueryClient();
  // answered here: kept out until the chat catches up, so an answered one doesn't flash back before its list reloads
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const forget = (key: string, back: boolean) => setGone((g) => { const n = new Set(g); if (back) n.delete(key); else n.add(key); return n; });
  const [at, setAt] = useState<string | null>(null);
  const [mode, setMode] = useState<"answer" | "change" | "type">("answer");
  // an Allow card's input as it's being edited by hand, sent with Allow
  const [draft, setDraft] = useState<{ approval: Approval; value: Json } | null>(null);
  const [confirmDialog, confirm] = useConfirm(above);

  const open = items.filter((i) => !gone.has(i.key));
  const current = open.find((i) => i.key === at) ?? open[0];
  const index = current ? open.indexOf(current) : -1;
  // a question set's place: which question, the answers so far, the picks on pick-many ones
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [picks, setPicks] = useState<Record<string, string[]>>({});
  // the draft's words as they've fixed them, by hand
  const [edit, setEdit] = useState<Edit>();
  useEffect(() => {
    setEdit(undefined);
    const first = !!current && changeFirst.key === current.key;
    if (first) changeFirst.key = "";
    setMode(first ? "change" : "answer");
    setStep(0);
    setAnswers({});
    setPicks({});
  }, [current?.key]);

  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) {
      onRoom(0);
      return;
    }
    onRoom(el.offsetHeight);
    const watch = new ResizeObserver(() => onRoom(el.offsetHeight));
    watch.observe(el);
    return () => watch.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onRoom is a state setter
  }, [!!current]);

  // a tap answers at once; the answered one leaves the bar
  const act = (_label: string, run: () => void) => {
    if (!current) return;
    haptic("success");
    forget(current.key, false);
    run();
    setAt(null);
    setMode("answer");
  };
  const decide = (a: Approval, decision: "once" | "always" | "deny", input?: Json) =>
    void api(`/approvals/${a.id}`, { decision, ...(input !== undefined && decision !== "deny" && { input }) })
      .catch((e: Error) => {
        // still waiting: back in the bar to answer again
        forget(a.id, true);
        toast.error(e.message || "Couldn't send your answer. Try again.");
      })
      .finally(() => void queryClient.invalidateQueries({ queryKey: approvalsQueryKey }));
  const skip = () => setAt(open[(index + 1) % open.length]!.key);

  // the main answer of what's showing: Cmd/Ctrl+Enter, and the big button
  let primary: (() => void) | undefined;
  // Change on what's showing (the E key too)
  let change = () => setMode("change");
  let body: ReactNode = null;
  let title = "";

  if (current?.kind === "approval") {
    const a = current.approval;
    const d = draftOf(a.input, `${a.app} ${a.appName} ${a.action}`);
    const verb = verbOf(a);
    const was = d && before.get(`${a.action}|${d.to}`);
    const edited =
      d && edit && (edit.body.trim() !== d.body.trim() || (edit.to ?? "") !== (d.to ?? "") || (edit.subject ?? "") !== (d.subject ?? "")) ? edit : undefined;
    // a code only they can read: a box for it, typed by the server straight into the page
    const box = a.box;
    const canEdit = !!a.editable && !!a.input && typeof a.input === "object" && !Array.isArray(a.input) && Object.keys(a.input).length > 0;
    title = `${titleOf(a)} · ${a.appName}`;
    if (box) body = <CodeBox key={a.id} box={box} onSend={(code) => act(`Typed: ${titleOf(a)}`, () => decide(a, "once", { code }))} onSkip={() => act(`Not done: ${titleOf(a)}`, () => decide(a, "deny"))} />;
    else {
    change = () => (onChange ? onChange(a) : setMode("change"));
    // the action's input with their own fixes in place of Emplio's words
    const withEdits = (): Record<string, Json> =>
      edited && d
        ? {
            ...(a.input as Record<string, Json>),
            [d.key]: d.html ? edited.body.replace(/\n/g, "<br>") : edited.body,
            ...(d.toField && edited.to !== undefined && { [d.toField.key]: d.toField.list ? edited.to.split(",").map((x) => x.trim()).filter(Boolean) : edited.to }),
            ...(d.subjectField && edited.subject !== undefined && { [d.subjectField.key]: edited.subject }),
          }
        : (structuredClone(a.input) as Record<string, Json>);
    // their own fix goes out as written, in place of Emplio's words
    primary = () =>
      act(titleOf(a), () =>
        edited ? decide(a, "once", withEdits()) : decide(a, "once"),
      );
    const editAll = canEdit ? () => setDraft({ approval: a, value: withEdits() }) : undefined;
    body =
      mode === "change" ? (
        <>
        {/* what's being changed stays in view while they say how */}
        <Scroll>{d ? <Draft {...d} /> : <Fields approval={a} />}</Scroll>
        <Change
          about={titleOf(a)}
          chips={d ? WORDING : []}
          placeholder="Say what to change…"
          onBack={() => setMode("answer")}
          onSend={(note) =>
            act(`Change: ${note}`, () => {
              if (d) before.set(`${a.action}|${d.to}`, edited?.body ?? d.body);
              // the note goes first, so Emplio has it when it hears the answer
              send(`Change "${titleOf(a)}" before it goes: ${note}`);
              decide(a, "deny");
            })
          }
          extra={
            editAll && (
              <Button variant="ghost" size="sm" onClick={editAll}>
                Edit it myself
              </Button>
            )
          }
        />
        </>
      ) : (
        <>
          <Scroll>{d ? <Draft {...d} was={was} edit={a.editable ? edit : undefined} onEdit={a.editable ? setEdit : undefined} onAll={editAll} /> : <Fields approval={a} />}</Scroll>
          <Row>
            <Big onClick={primary} keys>
              {verb}
              {edited && <span className="font-normal opacity-80">· your edit</span>}
            </Big>
            <Big variant="outline" onClick={change}>
              <PencilIcon /> Change
            </Big>
            <Big variant="ghost" onClick={() => act(`Not done: ${titleOf(a)}`, () => decide(a, "deny"))}>
              Deny
            </Big>
          </Row>
          {!a.oneOff && (
            <Button
              variant="link"
              size="xs"
              className="-mt-1 self-start px-0 text-muted-foreground"
              onClick={() =>
                confirm({
                  title: "Always allow this?",
                  description: `${a.action.startsWith("browser.press_on_") ? `Emplio will press buttons like this on ${a.appName}` : `${titleOf(a)} in ${a.appName} will run`} without asking you from now on. You can undo this in Settings, under Always allowed.`,
                  action: "Confirm",
                  safe: true,
                  onConfirm: () => act(`Always allowed: ${titleOf(a)}`, () => decide(a, "always")),
                })
              }
            >
              Always allow this
            </Button>
          )}
        </>
      );
    }
  } else if (current?.kind === "ask") {
    // Emplio's questions, one at a time right here; several go as one message, "question answer" a line (ask-card.tsx)
    const cards = current.cards;
    const qi = Math.min(step, cards.length - 1);
    const c = cards[qi]!;
    const several = cards.length > 1;
    const picked = picks[c.id] ?? [];
    const options = c.options.filter((o) => !/^(other|something else|none of these)\.?$/i.test(o.trim()));
    // "Change it" on a draft opens the change box, so what to change goes with it
    const changes = (o: string) => !!c.text && /^(change|edit)\b/i.test(o);
    const editedText = c.text && edit && edit.body.trim() !== c.text.trim() ? edit.body : undefined;
    const answer = (picked: string) => {
      // a yes to a draft they fixed themselves: the fixed one goes with it
      const text = editedText && !changes(picked) && !/^(no|not|don'?t|skip|cancel)\b/i.test(picked) ? `${picked}, with my edits:\n\n${editedText}` : picked;
      if (c.text && picked.startsWith("Change it:")) before.set("ask", editedText ?? c.text);
      const all = { ...answers, [c.id]: text };
      if (qi < cards.length - 1) {
        haptic("tap");
        setAnswers(all);
        setStep(qi + 1);
        setMode("answer");
        return;
      }
      const message = several ? cards.map((q) => `${q.question} ${all[q.id]!.trim()}`).join("\n") : text;
      act(text, () => (current.reply ?? send)(message));
    };
    const toggle = (o: string) => setPicks((p) => ({ ...p, [c.id]: picked.includes(o) ? picked.filter((x) => x !== o) : [...picked, o] }));
    const next = qi < cards.length - 1 ? "Next" : several ? "Send answers" : "Send";
    const other = (
      <Button variant="ghost" onClick={() => setMode("type")} className="h-11 rounded-full px-3 text-[0.95rem] text-muted-foreground pointer-fine:h-9 pointer-fine:text-sm">
        <PencilIcon /> {options.length ? "Something else" : "Type your answer"}
      </Button>
    );
    title = c.question.replace(/\s*(pick|choose|select) (all|any) that apply\.?$/i, "");
    // one yes-or-no-like question: its first answer is the main one (Cmd/Ctrl+Enter)
    // the main answer: Emplio's pick, else the first one when it's a lone question
    const best = c.pick !== undefined ? c.options[c.pick] : !several ? options[0] : undefined;
    if (!c.multi && best && !changes(best)) primary = () => answer(best);
    if (c.multi && picked.length) primary = () => answer(picked.join(", "));
    body =
      mode !== "answer" ? (
        <Change
          about={mode === "change" ? "the draft" : undefined}
          chips={mode === "change" ? WORDING : []}
          placeholder={mode === "change" ? "Say what to change…" : "Type your answer"}
          onBack={() => setMode("answer")}
          onSend={(t) => answer(mode === "change" ? `Change it: ${t}` : t)}
        />
      ) : (
        <>
          {several && (
            <div className="-mt-1 flex items-center gap-2 text-xs text-muted-foreground">
              {qi > 0 && (
                <Button variant="ghost" size="icon-xs" aria-label="Previous question" className="-ml-1" onClick={() => setStep(qi - 1)}>
                  <ChevronLeftIcon />
                </Button>
              )}
              <span className="tabular-nums">
                Question {qi + 1} of {cards.length}
                {c.multi && " · Pick any"}
              </span>
              <span className="ml-auto flex gap-1" aria-hidden>
                {cards.map((q, i) => (
                  <span key={q.id} className={`h-1.5 rounded-full transition-all ${i === qi ? "w-4 bg-primary" : i < qi ? "w-1.5 bg-primary/50" : "w-1.5 bg-border"}`} />
                ))}
              </span>
            </div>
          )}
          {c.text && (
            <Scroll>
              <Draft body={c.text} was={before.get("ask")} edit={edit} onEdit={setEdit} />
            </Scroll>
          )}
          {c.multi && !several && <p className="-mt-1 text-xs text-muted-foreground">Pick any</p>}
          <div className="flex shrink-0 flex-wrap gap-2">
            {options.map((o, i) => {
              // pick-many: ticked; pick-one: the answer already given, when they come back to it
              const on = c.multi ? picked.includes(o) : answers[c.id] === o;
              const main = !c.multi && o === best && !changes(o) && (!several || answers[c.id] === undefined);
              return (
                <Button
                  key={o}
                  variant={main || on ? "default" : "outline"}
                  aria-pressed={c.multi ? on : undefined}
                  onClick={() => (c.multi ? toggle(o) : changes(o) ? setMode("change") : answer(o))}
                  className="h-auto min-h-11 max-w-full shrink rounded-3xl px-4 py-2 text-left text-[0.95rem] whitespace-normal pointer-fine:min-h-9 pointer-fine:px-3.5 pointer-fine:py-1.5 pointer-fine:text-sm"
                >
                  {on && <CheckIcon />}
                  {changes(o) && <PencilIcon />}
                  {o}
                  {main && c.pick !== undefined && <SparklesIcon className="opacity-70" aria-label="Emplio's pick" />}
                </Button>
              );
            })}
            {/* a typed answer, shown when they come back to it */}
            {!c.multi && answers[c.id] && !options.includes(answers[c.id]!) && (
              <Button onClick={() => answer(answers[c.id]!)} className="h-auto min-h-11 max-w-full shrink rounded-3xl px-4 py-2 text-left text-[0.95rem] whitespace-normal pointer-fine:min-h-9 pointer-fine:px-3.5 pointer-fine:py-1.5 pointer-fine:text-sm">
                <CheckIcon />
                {answers[c.id]}
              </Button>
            )}
            {!c.multi && other}
          </div>
          {!c.multi && several && answers[c.id] && (
            <div className="flex shrink-0 justify-end">
              <Big onClick={() => answer(answers[c.id]!)}>{next}</Big>
            </div>
          )}
          {c.multi && (
            // pick-many: write your own on the left, move on on the right
            <div className="flex shrink-0 items-center justify-between gap-2">
              {other}
              <Big onClick={primary} keys={!!picked.length}>
                {next}
              </Big>
            </div>
          )}
        </>
      );
  } else if (current?.kind === "next") {
    const card = current.card;
    const [first, ...rest] = card.buttons;
    title = card.question;
    if (first) primary = () => act(first, () => onNext(first, card.question));
    body = (
      <Row>
        {first && (
          <Big onClick={primary} keys>
            {first}
          </Big>
        )}
        {rest.map((b) => (
          <Big key={b} variant="outline" onClick={() => act(b, () => onNext(b, card.question))}>
            {b}
          </Big>
        ))}
      </Row>
    );
  }

  // Cmd/Ctrl+Enter takes the main answer, before the chat box sees it (it would send what's typed);
  // when nothing is being typed: E change, L later (the next one), J/K move through what's waiting
  const canChange = (current?.kind === "approval" && !current.approval.box) || (current?.kind === "ask" && !!current.cards[0]?.text);
  const later = () => (open.length > 1 ? skip() : current?.kind === "next" ? onCloseNext() : undefined);
  const primaryRef = useRef(primary);
  primaryRef.current = mode === "answer" ? primary : undefined;
  const keysRef = useRef<Record<string, () => void>>({});
  keysRef.current =
    mode === "answer" && current
      ? {
          ...(canChange && { e: change }),
          l: later,
          j: () => open.length > 1 && skip(),
          k: () => open.length > 1 && setAt(open[(index - 1 + open.length) % open.length]!.key),
        }
      : {};
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      const key = keysRef.current[e.key.toLowerCase()];
      const typing = (e.target as Element).closest?.('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="alertdialog"]');
      if (key && !typing && !e.metaKey && !e.ctrlKey && !e.altKey && !e.repeat) {
        e.preventDefault();
        key();
        return;
      }
      if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.repeat || e.isComposing || !primaryRef.current) return;
      if ((e.target as Element).closest?.(NOT_FOR_THE_BAR)) return;
      e.preventDefault();
      e.stopPropagation();
      primaryRef.current();
    };
    window.addEventListener("keydown", press, true);
    return () => window.removeEventListener("keydown", press, true);
  }, []);

  if (!current) return null;
  const others = open.filter((i) => i !== current);
  return (
    <div ref={box} className={className}>
      <Swipe onRight={mode === "answer" ? primary : undefined} onLeft={mode === "answer" && (open.length > 1 || current.kind === "next") ? later : undefined}>
      <Card size="sm" className="max-h-[min(34rem,62dvh)] gap-3 px-3 shadow-lg animate-in fade-in slide-in-from-bottom-2 duration-200">
        {current && (
          <>
            <div className="flex shrink-0 items-center gap-2">
              {open.length > 1 && (
                <span className="shrink-0 rounded-md bg-primary/10 px-1.5 py-0.5 text-xs font-medium text-primary tabular-nums">
                  {index + 1} of {open.length}
                </span>
              )}
              {current.kind === "approval" && <AppLogo src={current.approval.logo} className="size-5" />}
              <p className="min-w-0 flex-1 text-[0.9rem] leading-snug font-medium">
                {current.kind === "ask" && current.from && <span className="mr-1.5 text-muted-foreground">{current.from}:</span>}
                {title}
              </p>
              {open.length > 1 && (
                <Button variant="ghost" size="xs" onClick={skip} className="shrink-0 text-muted-foreground">
                  Skip <ChevronRightIcon />
                </Button>
              )}
              {current.kind === "next" && (
                <Button variant="ghost" size="icon-xs" aria-label="Close" onClick={onCloseNext} className="shrink-0 text-muted-foreground">
                  <XIcon />
                </Button>
              )}
            </div>
            {body}
            {/* the rest of what's waiting, a line each: tap one to answer it now */}
            {mode === "answer" && others.length > 0 && (
              <div className="-mx-3 -mb-1 flex shrink-0 flex-col border-t px-1.5 pt-1.5">
                {others.slice(0, 3).map((i) => (
                  <button
                    key={i.key}
                    type="button"
                    onClick={() => setAt(i.key)}
                    className="flex min-w-0 items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <span className={`size-1.5 shrink-0 rounded-full ${i.kind === "approval" ? "bg-warning" : "bg-primary/60"}`} />
                    <span className="min-w-0 flex-1 truncate">{lineOf(i)}</span>
                  </button>
                ))}
                {others.length > 3 && <span className="px-1.5 py-1 text-xs text-muted-foreground">{others.length - 3} more after these</span>}
              </div>
            )}
          </>
        )}
        {confirmDialog}
        <Dialog open={!!draft} onOpenChange={(o) => !o && setDraft(null)}>
          <DialogContent className={`flex max-h-[85dvh] flex-col sm:max-w-lg ${above ?? ""}`}>
            <DialogHeader>
              <DialogTitle>Edit before allowing</DialogTitle>
              <DialogDescription>{draft && `${titleOf(draft.approval)} in ${draft.approval.appName} runs with what you leave here.`}</DialogDescription>
            </DialogHeader>
            <div className="-mx-4 min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-1">
              {draft && <InputEditor value={draft.value} onChange={(value) => setDraft({ ...draft, value })} />}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDraft(null)}>
                Cancel
              </Button>
              <Button
                onClick={() => {
                  const { approval, value } = draft!;
                  setDraft(null);
                  act(titleOf(approval), () => decide(approval, "once", value));
                }}
              >
                Allow with changes
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </Card>
      </Swipe>
    </div>
  );
}

// On a phone, swipe the card: right takes the main answer (Emplio's pick), left leaves it for later.
// A swipe is a sideways drag past a third of the card; anything less springs back, and a drag isn't a tap.
function Swipe({ children, onRight, onLeft }: { children: ReactNode; onRight?: () => void; onLeft?: () => void }) {
  const [dx, setDx] = useState(0);
  const start = useRef<{ x: number; y: number; w: number; id: number } | null>(null);
  const moved = useRef(false);
  const allowed = (d: number) => (d > 0 ? !!onRight : !!onLeft);
  const hint = dx > 0 ? "Emplio's pick" : "Later";
  return (
    <div
      className="relative touch-pan-y"
      onPointerDown={(e) => {
        if (e.pointerType !== "touch" || (!onRight && !onLeft)) return;
        start.current = { x: e.clientX, y: e.clientY, w: e.currentTarget.offsetWidth, id: e.pointerId };
        moved.current = false;
      }}
      onPointerMove={(e) => {
        const s = start.current;
        if (!s || e.pointerId !== s.id) return;
        const d = e.clientX - s.x;
        if (!moved.current && (Math.abs(d) < 12 || Math.abs(e.clientY - s.y) > Math.abs(d))) return;
        moved.current = true;
        setDx(allowed(d) ? d : d / 6);
      }}
      onPointerUp={() => {
        const s = start.current;
        start.current = null;
        if (!s) return;
        const far = Math.abs(dx) > s.w / 3 && allowed(dx);
        setDx(0);
        if (far) {
          haptic("success");
          (dx > 0 ? onRight : onLeft)?.();
        }
      }}
      onPointerCancel={() => ((start.current = null), setDx(0))}
      onClickCapture={(e) => {
        if (moved.current) {
          e.stopPropagation();
          e.preventDefault();
          moved.current = false;
        }
      }}
    >
      {dx !== 0 && (
        <div className={`absolute inset-0 flex items-center rounded-xl px-5 text-sm font-medium ${dx > 0 ? "justify-start bg-primary/15 text-primary" : "justify-end bg-muted text-muted-foreground"}`}>
          {allowed(dx) && hint}
        </div>
      )}
      <div style={{ transform: dx ? `translateX(${dx}px)` : undefined, transition: dx ? "none" : "transform 200ms ease-out" }}>{children}</div>
    </div>
  );
}

// What it'll do, scrolling inside the bar, so the buttons stay in view however long it is
function Scroll({ children }: { children: ReactNode }) {
  return <div className="-mx-3 flex min-h-0 flex-col gap-3 overflow-y-auto overscroll-contain px-3">{children}</div>;
}

function Row({ children }: { children: ReactNode }) {
  return <div className="flex shrink-0 flex-wrap items-center gap-2">{children}</div>;
}

// thumb-sized on phones, the usual size with a mouse; the main one shows its keys
// A code only they can read (sent to them, or in the picture): typed straight into the page, never seen by Emplio
function CodeBox({ box, onSend, onSkip }: { box: NonNullable<Approval["box"]>; onSend: (code: string) => void; onSkip: () => void }) {
  const [code, setCode] = useState("");
  return (
    <form className="flex flex-col gap-3" onSubmit={(e) => (e.preventDefault(), code.trim() && onSend(code.trim()))}>
      {/* a data address, not a file of ours */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {box.picture && <img src={box.picture} alt="What to type" className="max-h-40 max-w-full self-start rounded-lg border bg-white object-contain p-1" />}
      <Input autoFocus aria-label={box.label} placeholder="Type it here" autoComplete="one-time-code" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={code} onChange={(e) => setCode(e.target.value)} className="h-11 text-base" />
      <Row>
        <Button type="submit" disabled={!code.trim()} className="h-10 flex-auto rounded-xl px-3 text-[0.95rem] sm:flex-none pointer-fine:h-9 pointer-fine:rounded-lg pointer-fine:text-sm">
          Done
        </Button>
        <Big variant="ghost" onClick={onSkip}>
          Skip
        </Big>
      </Row>
    </form>
  );
}

function Big({ children, onClick, variant = "default", keys }: { children: ReactNode; onClick?: () => void; variant?: "default" | "outline" | "ghost"; keys?: boolean }) {
  return (
    <Button
      variant={variant}
      disabled={!onClick}
      onClick={onClick}
      aria-keyshortcuts={keys ? "Meta+Enter Control+Enter" : undefined}
      className="h-10 flex-auto rounded-xl px-3 text-[0.95rem] sm:flex-none pointer-fine:h-9 pointer-fine:rounded-lg pointer-fine:text-sm"
    >
      {children}
      {keys && (
        // keyboards only: a phone that reports a fine pointer (a stylus, a mouse) still gets none under sm
        <KbdGroup className="hidden sm:pointer-fine:inline-flex">
          <Kbd className="h-5 min-w-5 rounded border border-primary-foreground/20 bg-transparent px-1 text-primary-foreground">
            {typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? <CommandIcon className="size-3" /> : "Ctrl"}
          </Kbd>
          <Kbd className="h-5 min-w-5 rounded border border-primary-foreground/20 bg-transparent px-1 text-primary-foreground">
            <CornerDownLeftIcon className="size-3" />
          </Kbd>
        </KbdGroup>
      )}
    </Button>
  );
}

// A message to read before it goes, as the person it's for will see it: an email with To and Subject, a chat
// message as a bubble. Tap the words to fix them yourself; after a change, the words added are marked and the cut ones struck.
export function Draft({
  to,
  subject,
  body,
  chat,
  was,
  edit,
  onEdit,
  onAll,
}: {
  to?: string;
  subject?: string;
  body: string;
  chat?: boolean;
  was?: string;
  edit?: Edit;
  onEdit?: (edit: Edit | undefined) => void;
  // every field of the action, in the full editor (the ones this card doesn't show too)
  onAll?: () => void;
}) {
  const start = () => onEdit?.({ body, to, subject });
  const line = (k: "to" | "subject", label: string) => (
    <input
      value={edit?.[k] ?? ""}
      onChange={(e) => onEdit?.({ ...edit!, [k]: e.currentTarget.value })}
      aria-label={label}
      className={`w-full bg-transparent outline-none ${k === "subject" ? "pt-0.5 text-sm font-medium" : ""}`}
    />
  );
  const [all, setAll] = useState(false);
  const [diff, setDiff] = useState(true);
  const pieces = useMemo(() => (was && was.trim() !== body.trim() ? wordDiff(was, body) : undefined), [was, body]);
  // marked only when it's plainly a new version of the same message (most words kept), not some other draft
  const kept = pieces ? pieces.filter((p) => p.kind === "same").reduce((n, p) => n + p.text.length, 0) / body.length : 0;
  const changed = !!pieces && kept > 0.3 && edit === undefined;
  const long = body.length > 320 || body.split("\n").length > 6;
  const words =
    edit !== undefined ? (
      <textarea
        autoFocus={!to && !subject}
        value={edit.body}
        onChange={(e) => onEdit?.({ ...edit, body: e.currentTarget.value })}
        onKeyDown={(e) => e.key === "Escape" && onEdit?.(undefined)}
        aria-label="Edit the message"
        className="field-sizing-content w-full resize-none bg-transparent leading-relaxed outline-none"
      />
    ) : (
      <p
        role={onEdit ? "button" : undefined}
        tabIndex={onEdit ? 0 : undefined}
        title={onEdit ? "Tap to edit" : undefined}
        onClick={start}
        onKeyDown={(e) => e.key === "Enter" && start()}
        className={`leading-relaxed whitespace-pre-wrap break-words ${onEdit ? "cursor-text" : ""} ${long && !all && !(changed && diff) ? "line-clamp-6" : ""}`}
      >
        {changed && diff
          ? pieces!.map((p, i) =>
              p.kind === "same" ? (
                p.text
              ) : p.kind === "added" ? (
                <mark key={i} className="rounded-sm bg-primary/15 text-foreground">
                  {p.text}
                </mark>
              ) : (
                <del key={i} className="mr-1 text-muted-foreground/70">
                  {p.text}
                </del>
              ),
            )
          : body}
      </p>
    );
  const foot = (
    <div className="flex items-center gap-3 text-xs text-muted-foreground empty:hidden">
      {long && edit === undefined && !(changed && diff) && (
        <Button variant="link" size="xs" className="px-0 text-muted-foreground" onClick={() => setAll((x) => !x)}>
          {all ? "Show less" : "Show all"}
        </Button>
      )}
      {changed && (
        <Button variant="link" size="xs" className="px-0 text-muted-foreground" onClick={() => setDiff((x) => !x)}>
          {diff ? "Hide changes" : "Show changes"}
        </Button>
      )}
      {edit !== undefined && (
        <Button variant="link" size="xs" className="px-0 text-muted-foreground" onClick={() => onEdit?.(undefined)}>
          Undo my edits
        </Button>
      )}
      {onAll && (
        <Button variant="link" size="xs" className="px-0 text-muted-foreground" onClick={onAll}>
          Edit all fields
        </Button>
      )}
      {onEdit && edit === undefined && <span className="ml-auto inline-flex items-center gap-1"><PencilIcon className="size-3" /> Tap to edit</span>}
    </div>
  );
  if (chat)
    return (
      <div className="flex flex-col gap-1 text-sm">
        {to && <span className="truncate text-xs text-muted-foreground">To {to}</span>}
        <div className="max-w-[90%] self-end rounded-2xl rounded-tr-sm bg-emerald-50 px-3 py-2 shadow-xs dark:bg-emerald-950/50">{words}</div>
        {foot}
      </div>
    );
  return (
    <div className="flex flex-col rounded-xl border bg-background text-sm">
      {(to || subject) && (
        <div className={`flex flex-col border-b px-3 py-2 text-xs ${onEdit && edit === undefined ? "cursor-text" : ""}`} onClick={edit === undefined ? start : undefined}>
          {to && (
            <span className="flex gap-1 truncate">
              <span className="text-muted-foreground">To</span>
              {edit ? line("to", "To") : to}
            </span>
          )}
          {subject && (edit ? line("subject", "Subject") : <span className="truncate pt-0.5 text-sm font-medium">{subject}</span>)}
        </div>
      )}
      <div className="flex flex-col gap-1 px-3 py-2.5">
        {words}
        {foot}
      </div>
    </div>
  );
}

// Saying what to change (or typing an answer): quick picks, a box, the mic; Back returns to the buttons
function Change({
  about,
  chips,
  placeholder,
  onSend,
  onBack,
  extra,
}: {
  about?: string;
  chips: string[];
  placeholder: string;
  onSend: (text: string) => void;
  onBack: () => void;
  extra?: ReactNode;
}) {
  const [text, setText] = useState("");
  const go = (t: string) => t.trim() && (haptic("tap"), onSend(t.trim()));
  return (
    <div className="flex shrink-0 flex-col gap-2">
      {about && (
        <div className="flex items-center justify-between gap-2 border-l-2 border-primary bg-primary/5 py-1 pr-1 pl-2.5 text-xs">
          <span className="min-w-0 truncate font-medium text-primary">Changing {about}</span>
          <Button variant="ghost" size="icon-xs" aria-label="Back to the buttons" onClick={onBack}>
            <XIcon />
          </Button>
        </div>
      )}
      {!!chips.length && (
        <div className="flex flex-wrap gap-1.5">
          {chips.map((c) => (
            <Button key={c} variant="outline" size="sm" className="rounded-full" onClick={() => go(c)}>
              {c}
            </Button>
          ))}
        </div>
      )}
      <form
        className="flex items-center gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          go(text);
        }}
      >
        <Input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} aria-label={placeholder} className="h-10 rounded-full px-4" />
        <VoiceInput onText={(t) => setText((s) => [s.trim(), t].filter(Boolean).join(" "))} />
        <Button type="submit" size="icon" disabled={!text.trim()} aria-label="Send" className="size-10 shrink-0 rounded-full">
          <ArrowUpIcon />
        </Button>
      </form>
      {(extra || !about) && (
        <div className="flex items-center justify-between">
          {!about ? (
            <Button variant="ghost" size="sm" onClick={onBack} className="text-muted-foreground">
              Back
            </Button>
          ) : (
            <span />
          )}
          {extra}
        </div>
      )}
    </div>
  );
}
