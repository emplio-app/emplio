"use client";

import { type Approval, type AskCard as Ask, type ConnectCard as Card, type PlanStep, type SaveLoginCard } from "@emplio/shared";
import type { UIMessage } from "ai";
import { CheckIcon, ChevronRightIcon, MinusIcon } from "lucide-react";
import { Fragment, type ReactNode, useState } from "react";
import { BrowserChip } from "@/components/chat/browser-panel";
import { ApprovalCard } from "@/components/chat/approval-card";
import { AskCard } from "@/components/chat/ask-card";
import { ConnectCard } from "@/components/chat/connect-card";
import { SaveLoginCardView } from "@/components/logins/save-login";
import { MadeCards } from "@/components/files/file-viewer";
import { PlanCard } from "@/components/chat/plan-card";

// a file the command made (backend made.ts); older messages have no id
type Saved = { id?: string; url: string; filename: string; mediaType?: string };
import { Shimmer } from "@/components/ai-elements/shimmer";
import { Spinner } from "@/components/ui/spinner";
import { Badge } from "@/components/ui/badge";
import { Collapsible, CollapsibleContent } from "@/components/ui/collapsible";

// a step the agent ran: a program in code mode (Python in chats from before), or a bash command
export const isStep = (type: string) => type === "tool-code" || type === "tool-bash" || type === "tool-python";

type BashPart = {
  type: "tool-code" | "tool-bash" | "tool-python";
  toolCallId: string;
  state: string;
  // its code and what that printed never leave the server
  input?: { description?: string };
  output?: {
    exitCode?: number;
    refused?: boolean;
    // each thing it did, in words, and the one under way (backend did.ts)
    did?: Line[];
    now?: string;
    saved?: Saved[];
    browser?: { id?: string; liveUrl?: string };
    connect?: Card[];
    logins?: SaveLoginCard[];
    // questions with answers to tap (emplio ask)
    asks?: Ask[];
    // app actions it asked the person's OK for (while it waits, the only output so far: preliminary)
    approvals?: Approval[];
    // the checklist after this command changed it (emplio plan)
    plan?: PlanStep[];
    // queued messages the agent took in when this command finished (chat.ts steering)
    messagesFromPerson?: { id: string; text: string }[];
    // how long it took (chat.ts); older replies don't have it
    ms?: number;
    // where it ran (sandbox.ts runBash)
    where?: string;
  };
  preliminary?: boolean;
};

// a stretch of the model's thinking, and how long it took
type ThoughtPart = { thought: string; thinking: boolean; ms?: number };
const isThought = (x: BashPart | ThoughtPart): x is ThoughtPart => "thought" in x;
const lastTool = (steps: (BashPart | ThoughtPart)[]) => steps.findLast((t): t is BashPart => !isThought(t));

// Text and commands in the order the agent produced them: consecutive text merges into one reply block,
// consecutive commands fold behind one line (until one asked for an OK). Thinking between commands goes in that
// fold with them, so a long job is one line, not Thought / Ran / Thought / Ran…; thinking with no command next to it
// stays its own line.
export function AssistantParts({
  message,
  streaming,
  renderText,
}: {
  message: UIMessage;
  streaming: boolean;
  renderText: (text: string, streaming: boolean) => ReactNode;
}) {
  const built: ({ text: string } | { tools: BashPart[] } | { said: string[] } | ThoughtPart)[] = [];
  for (const p of message.parts) {
    const last = built.at(-1);
    if (p.type === "reasoning") {
      if (!p.text.trim()) continue;
      // how long it took (backend chat.ts timeThinking): on a saved reply as ms, while it streams in the provider's data
      const took = (p as { ms?: number }).ms ?? (p.providerMetadata?.emplio as { ms?: number } | undefined)?.ms;
      if (last && "thought" in last) {
        last.thought += "\n\n" + p.text;
        last.thinking = p.state === "streaming";
        if (took !== undefined) last.ms = (last.ms ?? 0) + took;
      } else built.push({ thought: p.text, thinking: p.state === "streaming", ms: took });
    } else if (p.type === "text") {
      if (!p.text.trim()) continue;
      if (last && "text" in last) last.text += "\n\n" + p.text;
      else built.push({ text: p.text });
    } else if (isStep(p.type) && !(p as unknown as BashPart).output?.refused) {
      // an approval card ends the run, so what came after it shows below it, in order
      if (last && "tools" in last && !last.tools.at(-1)!.output?.approvals?.length) last.tools.push(p as unknown as BashPart);
      else built.push({ tools: [p as unknown as BashPart] });
      // what the person sent meanwhile shows where the agent read it, as their own message
      const said = (p as unknown as BashPart).output?.messagesFromPerson;
      if (said?.length) built.push({ said: said.map((m) => m.text) });
    }
  }
  // thinking right after a run of commands joins that run, and so do the commands after it; the first thinking,
  // before any command, stays its own line, so it's seen
  const segments: ({ text: string } | { steps: (BashPart | ThoughtPart)[] } | { said: string[] } | ThoughtPart)[] = [];
  for (const b of built) {
    const prev = segments.at(-1);
    // a run that ended asking for an OK takes nothing more: what follows shows below its card
    const open = prev && "steps" in prev && !lastTool(prev.steps)?.output?.approvals?.length ? prev : null;
    if ("tools" in b) {
      if (open) open.steps.push(...b.tools);
      else segments.push({ steps: [...b.tools] });
    } else if ("thought" in b && open) open.steps.push(b);
    else segments.push(b);
  }
  // one checklist card per reply: where the agent first made it, showing its latest state
  const planned = message.parts.filter((p) => isStep(p.type) && (p as unknown as BashPart).output?.plan) as unknown as BashPart[];
  const plan = planned.at(-1)?.output?.plan;
  const planAt = planned[0]?.toolCallId;
  return segments.map((s, i) => {
    const isLast = i === segments.length - 1;
    return "thought" in s ? (
      <Thought key={i} text={s.thought} thinking={streaming && isLast && s.thinking} ms={s.ms} />
    ) : "said" in s ? (
      s.said.map((text, j) => (
        <p key={`${i}-${j}`} className="ml-auto max-w-[85%] rounded-2xl bg-secondary px-4 py-2.5 text-[0.9rem] leading-relaxed font-medium whitespace-pre-wrap">
          {text}
        </p>
      ))
    ) : "text" in s ? (
      <Fragment key={i}>{renderText(s.text, streaming && isLast)}</Fragment>
    ) : (
      <Fragment key={s.steps.find((t): t is BashPart => !isThought(t))?.toolCallId ?? i}>
        {plan && s.steps.some((t) => !isThought(t) && t.toolCallId === planAt) && <PlanCard steps={plan} live={streaming} />}
        <Actions
          steps={s.steps}
          streaming={streaming}
          live={streaming && isLast && s.steps.some((t) => (isThought(t) ? t.thinking : isPending(t)))}
        />
      </Fragment>
    );
  });
}

// how long a run took: "0.4s", "12s", "1m 12s"; whole: no tenths (a clock that ticks once a second)
const duration = (ms: number, whole = false) => {
  if (ms < 10_000 && !whole) return `${(ms / 1000).toFixed(1)}s`;
  const s = whole ? Math.floor(ms / 1000) : Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m${s % 60 ? ` ${s % 60}s` : ""}`;
};

// The model's thinking: open while it thinks, folded to one "Thought" line once it's done; a tap opens it again.
// "Thought for 4s", "Thought for 1m 12s"; replies from before it was timed just say "Thought"
const tookFor = (ms?: number) => {
  if (ms === undefined) return "Thought";
  const s = Math.max(1, Math.round(ms / 1000));
  return `Thought for ${s < 60 ? `${s}s` : `${Math.floor(s / 60)}m${s % 60 ? ` ${s % 60}s` : ""}`}`;
};

// Light on old phones: the label pulses in opacity and the chevron turns (both drawn by the graphics chip, no repaint),
// and folding is one short height-and-fade (grid rows 1fr → 0fr) instead of a JS animation. Reduced motion: instant.
// The text stays mounted when folded so it can slide shut; while it streams it sticks to its newest line
// (column-reverse keeps the scroll at the bottom with no script).
// only that it thought and for how long: what it thought is for Emplio, not the business owner
function Thought({ thinking, ms }: { text: string; thinking: boolean; ms?: number }) {
  return (
    <div className="py-1 text-sm text-muted-foreground">
      {thinking ? <Sweep text="Thinking…" /> : <span>{tookFor(ms)}</span>}
    </div>
  );
}

// The sweep runs on the clock, not from when it was drawn: "Thinking…" moves between the waiting line, the empty
// reply and the model's own thinking, each a new element, and a sweep restarting each time read as flicker.
function Sweep({ text }: { text: string }) {
  const [delay] = useState(() => `-${Date.now() % 2000}ms`);
  return (
    <span className="thinking-sweep" style={{ animationDelay: delay }}>
      {text}
    </span>
  );
}

// Every "Thinking…" and step label below a reply in progress: one look, the same as the model's own thinking line
export function ThinkingLine({ text }: { text: string }) {
  return (
    <div className="py-1 text-sm text-muted-foreground">
      <Sweep text={text} />
    </div>
  );
}

// still running: no output yet, or only an in-progress one (waiting on an approval card)
const isPending = (p: BashPart) => p.state === "input-streaming" || p.state === "input-available" || !!p.preliminary;

// its label comes first as it's written; steps from long ago have none
const label = (p: BashPart) => p.input?.description || (p.state === "input-streaming" ? "…" : "Working on it");

// A run of steps behind one line: "Ran 3 actions". Open, it's each thing they did.
// Downloads stay outside the fold: they're what the user came for.
function Actions({ steps, streaming, live }: { steps: (BashPart | ThoughtPart)[]; streaming: boolean; live: boolean }) {
  const [open, setOpen] = useState(false);
  const tools = steps.filter((t): t is BashPart => !isThought(t));
  const n = tools.reduce((sum, p) => sum + linesOf(p).length, 0);
  const noun = n === 1 ? "action" : "actions";
  const saved = tools.flatMap((p) => p.output?.saved ?? []);
  const cards = [...new Map(tools.flatMap((p) => p.output?.connect ?? []).map((c) => [c.app, c])).values()];
  const usedBrowser = tools.some((p) => p.output?.browser);
  // once done, the run's time: its commands and the thinking between them
  const times = steps.map((t) => (isThought(t) ? t.ms : t.output?.ms)).filter((ms) => ms !== undefined);
  const total = times.length ? times.reduce((a, b) => a + b, 0) : undefined;
  const wording = live ? `Running ${n} ${noun}…` : `Ran ${n} ${noun}${total === undefined ? "" : ` · ${duration(total)}`}`;
  return (
    <div className="flex w-full flex-col gap-1.5">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full min-w-0 items-center gap-1.5 py-1 text-left text-sm text-muted-foreground hover:text-foreground"
      >
        <ChevronRightIcon className={`size-3.5 shrink-0 transition-transform ${open ? "rotate-90" : ""}`} />
        {/* a new node per wording: iPhone Safari left the old words painted under the new ones while it pulsed */}
        {/* while the reply is written, each new wording writes itself in (globals.css .type-in) */}
        <span
          key={`${live}${n}`}
          className={`shrink-0 ${streaming ? "type-in" : ""}`}
          style={{ "--type-len": wording.length } as React.CSSProperties}
        >
          {/* the same light sweep as Emplio's own "thinking" line, not a pulse */}
          {live ? <Shimmer as="span">{wording}</Shimmer> : wording}
        </span>
      </button>
      <Collapsible open={open}>
        <CollapsibleContent>
        <div className="flex flex-col border-l pl-3">
          {steps.map((p, i) =>
            isThought(p) ? (
              <div key={`t${i}`} className="flex items-start gap-2 py-1 text-sm text-muted-foreground">
                <span className="flex h-5 shrink-0 items-center">{streaming && p.thinking ? <Spinner className="size-3.5" /> : <CheckIcon className="size-3.5" />}</span>
                <span>{streaming && p.thinking ? "Thinking…" : tookFor(p.ms)}</span>
              </div>
            ) : (
              <Did key={p.toolCallId} part={p} streaming={streaming} />
            ),
          )}
        </div>
        </CollapsibleContent>
      </Collapsible>
      {/* only the last run that used it: one way back to the panel, not one per run */}
      {usedBrowser && live && <BrowserChip className="self-start" />}
      <Results waiting={live} saved={saved} cards={cards} logins={tools.flatMap((p) => p.output?.logins ?? [])} approvals={tools.flatMap((p) => p.output?.approvals ?? [])} asks={tools.flatMap((p) => p.output?.asks ?? [])} />
    </div>
  );
}

// Downloads and connect cards stay outside the fold: they're what the user came for.
// One card per app, even if the agent asked twice.
function Results({
  waiting = false,
  saved,
  cards,
  logins = [],
  approvals = [],
  asks = [],
}: {
  waiting?: boolean;
  saved: Saved[];
  cards: Card[];
  logins?: SaveLoginCard[];
  approvals?: Approval[];
  asks?: Ask[];
}) {
  return (
    <>
      {!!asks.length && <AskCard cards={asks} />}
      {approvals.map((a) => (
        <ApprovalCard key={a.id} approval={a} waiting={waiting} />
      ))}
      {!!saved.length && <MadeCards files={saved} />}
      {[...new Map(cards.map((c) => [c.app, c])).values()].map((c) => (
        <ConnectCard key={c.app} card={c} />
      ))}
      {[...new Map(logins.map((l) => [l.name, l])).values()].map((l) => (
        <SaveLoginCardView key={l.name} card={l} />
      ))}
    </>
  );
}

// True while the agent is between a finished command and its next words.
// What a reply in progress is doing below its last line: the latest command's label, kept up until the next one
// starts (commands finish in a blink, and a label that flashed by read as flicker), even while it thinks in between;
// "Thinking…" before any command. Null while it's writing text.
export const doing = (message?: UIMessage) => {
  const last = message?.parts.filter((p) => p.type === "text" || isStep(p.type)).at(-1) as
    | BashPart
    | { type: "text" }
    | undefined;
  if (last?.type === "text") return null;
  // no command yet: the model's own thinking line says it already, once it has words (it isn't drawn before, and
  // nothing here meanwhile dropped the line for a moment: the chat jumped)
  const end = message?.parts.at(-1);
  if (!last && end?.type === "reasoning" && end.state === "streaming" && end.text.trim()) return null;
  const card = last?.preliminary ? last.output?.approvals?.find((a) => !a.decision) : undefined;
  if (card) return card.box ? "Waiting for you…" : "Waiting for your OK…";
  if (last?.preliminary && last.output?.now) return last.output.now;
  return last && label(last) !== "…" ? label(last) : "Thinking…";
};

// What one step did, a line each (backend did.ts): never its code, which is in the console. A step that did one thing, or
// one from before, is its own label.
type Line = { text: string; on?: boolean; failed?: boolean };
const linesOf = (p: BashPart): Line[] => {
  const did = p.output?.did ?? [];
  return did.length > 1 ? did : [{ text: label(p), on: isPending(p), failed: p.state === "output-error" || !!p.output?.exitCode }];
};

function Did({ part: p, streaming }: { part: BashPart; streaming: boolean }) {
  return linesOf(p).map((l, i) => {
    // a reply that ended with it still going was stopped
    const stopped = l.on && !streaming;
    return (
      <div key={i} className="flex items-start gap-2 py-1 text-sm text-muted-foreground">
        <span className="flex h-5 shrink-0 items-center">{l.on && streaming ? <Spinner className="size-3.5" /> : l.failed || stopped ? <MinusIcon className="size-3.5" /> : <CheckIcon className="size-3.5" />}</span>
        <span className="min-w-0 [overflow-wrap:anywhere]">{l.text}</span>
        {/* it usually tries another way next: a quiet note, not an alarm */}
        {(stopped || l.failed) && <span className="shrink-0 text-xs leading-5 opacity-70">{stopped ? "stopped" : "didn't work"}</span>}
        {/* for testing: where the step ran and how long it took, on a development server only */}
        {process.env.NODE_ENV === "development" && i === 0 && p.output?.where && (
          <Badge variant={p.output.where.startsWith("Server") ? "secondary" : "outline"} className="ml-auto shrink-0" title={p.output.where}>
            {p.output.ms !== undefined ? `${(p.output.ms / 1000).toFixed(1)}s` : p.output.where}
          </Badge>
        )}
      </div>
    );
  });
}
