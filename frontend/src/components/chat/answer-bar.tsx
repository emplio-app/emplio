"use client";

import type { Approval, AskCard as Ask, NextStep, SaveLoginCard } from "@emplio/shared";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeftIcon, ArrowUpIcon, CheckIcon, ChevronRightIcon, HashIcon, LockIcon, MessageCircleIcon, MessageCircleQuestionMarkIcon, PaperclipIcon, PencilIcon, PlayIcon, SendIcon, XIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Fields, titleOf } from "@/components/chat/approval-card";
import { AppLogo } from "@/components/chat/connect-card";
import { MessageResponse } from "@/components/ai-elements/message";
import { InputEditor, type Json } from "@/components/chat/input-editor";
import { VoiceInput } from "@/components/chat/voice-input";
import { useConfirm } from "@/components/confirm";
import { SignInBoxes, signInTitle } from "@/components/logins/save-login";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api, approvalsQueryKey } from "@/lib/api";
import { haptic } from "@/lib/haptics";
import { opensFiles, pickFiles, wantsFiles } from "@/lib/opens-files";
import { cn } from "@/lib/utils";
import { wordDiff } from "@/lib/word-diff";

// Everything Emplio can need from a person, as one card: a picture, a few words, and one green button. The same just
// above the chat box (AnswerBar, below) and on Home (home/need.tsx): an app action waiting for their OK (approvals.ts),
// a code only they can read, and its questions (emplio ask).

export const wide = "h-auto min-h-11 max-w-full shrink rounded-2xl px-4 py-2 text-left text-base font-semibold whitespace-normal";
// the answers, side by side
export const Row = ({ children }: { children: ReactNode }) => <div className="flex shrink-0 flex-wrap items-center gap-2">{children}</div>;
export const Small = ({ children }: { children: ReactNode }) => <p className="text-sm text-muted-foreground">{children}</p>;
export const Quiet = (p: React.ComponentProps<typeof Button>) => <Button variant="ghost" {...p} className="h-11 shrink-0 rounded-2xl px-3 text-base text-muted-foreground" />;
export const Round = ({ children, className }: { children: ReactNode; className?: string }) => <span className={cn("grid size-8 shrink-0 place-items-center rounded-full bg-primary/12 text-primary [&_svg]:size-4.5", className)}>{children}</span>;
// longer than this is for reading, not for a heading
const HEADING = 90;
// "GSTR-1" stays in one piece
export const Title = ({ children }: { children: string }) =>
  children.length > HEADING ? <p className="max-h-60 overflow-y-auto text-base whitespace-pre-wrap">{children}</p> : <h2 className="font-sans text-lg leading-snug font-semibold tracking-normal text-balance break-words">{children.replace(/(?<=\w)-(?=\d)/g, "\u2011")}</h2>;

// the main answer is found by this: Cmd/Ctrl+Enter and a swipe right press it (AnswerBar)
const MAIN = { "data-main": "" };

// likely answers, the likeliest first. green: it's the one to tap; on: the one they gave before
export const Options = ({ of, tell, green, on }: { of: string[]; tell: (text: string) => void; green?: boolean; on?: string }) => {
  const main = green ? Math.max(0, of.indexOf(on ?? "")) : -1;
  return of.map((o, i) => (
    <Button key={o} type="button" variant={i === main ? "default" : "secondary"} className={wide} onClick={() => tell(o)} {...(i === main && MAIN)}>
      {o === on && <CheckIcon />}
      {o}
    </Button>
  ));
};

// Their own words, when none of the buttons fit: one slim line under them, always in the same place. main: there are no
// buttons, so this is how it's answered. was: what they typed before
export function Reply({ hint, tell, main, was = "" }: { hint: string; tell: (text: string) => void; main?: boolean; was?: string }) {
  const [text, setText] = useState(was);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) tell(text.trim());
      }}
      className={cn("flex shrink-0 items-end gap-1 rounded-3xl border p-0.5 transition-colors focus-within:border-ring", main && "border-input bg-background")}
    >
      <Textarea
        aria-label={hint}
        placeholder={hint}
        rows={1}
        maxLength={4000}
        className="max-h-40 min-h-10 resize-none border-0 bg-transparent px-3.5 py-2 text-base leading-6 shadow-none focus-visible:ring-0 md:text-base md:leading-6 dark:bg-transparent"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          // a phone's return key makes a new line; a keyboard's sends
          if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || matchMedia("(pointer: coarse)").matches) return;
          e.preventDefault();
          e.currentTarget.form?.requestSubmit();
        }}
      />
      <span className="flex min-h-10 items-center">
        <VoiceInput onText={(t) => setText((s) => [s.trim(), t].filter(Boolean).join(" "))} />
      </span>
      {text.trim() && (
        <Button type="submit" size="icon" className="size-10 shrink-0 rounded-full" aria-label="Send">
          <ArrowUpIcon className="size-5" />
        </Button>
      )}
    </form>
  );
}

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
const CHAT = /whatsapp|telegram|slack|sms|teams|discord|messenger|instagram/i;
// key: which field holds the words (where an edit goes back); chat: a chat message (WhatsApp, Slack…)
const draftOf = (input: unknown, app = "") => {
  const key = BODY.find((k) => typeof (input as Record<string, unknown> | null)?.[k] === "string" && ((input as Record<string, string>)[k] ?? "").trim());
  const raw = key ? (input as Record<string, string>)[key]! : "";
  const to = fieldOf(input, TO);
  const subject = fieldOf(input, SUBJECT);
  // a short body is still a message when it has someone to go to or a subject ("test" to yourself)
  if (!raw.trim() || (raw.trim().length <= 15 && !to && !subject)) return undefined;
  return { to: to?.value, subject: subject?.value, body: plain(raw), key: key!, toField: to, subjectField: subject, html: /html/.test(key!) || /<[a-z][^>]*>/i.test(raw), chat: CHAT.test(app) };
};

// The last version of a draft that wasn't sent, by what it is and who it's for, so the new version can show what
// changed. ponytail: kept for this page only; a reload starts fresh
const before = new Map<string, string>();

// A message to read before it goes, changed if they like by tapping it. was: the version before this one
type Words = { body: string; to?: string; subject?: string };
function Message({ value, onChange, chat, was }: { value: Words; onChange?: (v: Words) => void; chat?: boolean; was?: string }) {
  const [first] = useState(value.body);
  const [seeing, setSeeing] = useState(false);
  const pieces = useMemo(() => (was && was.trim() !== first.trim() ? wordDiff(was, first) : undefined), [was, first]);
  // only when it's plainly a new version of the same message (most words kept), not some other draft
  const changed = !!pieces && pieces.filter((p) => p.kind === "same").reduce((n, p) => n + p.text.length, 0) / first.length > 0.3;
  const line = (k: "to" | "subject", label: string) =>
    value[k] !== undefined && (
      <Input aria-label={label} readOnly={!onChange} value={value[k]} onChange={(e) => onChange?.({ ...value, [k]: e.target.value })} className={cn("h-8 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0 dark:bg-transparent", k === "subject" ? "text-base font-semibold md:text-base" : "text-sm text-muted-foreground")} />
    );
  return (
    <>
      <div className="flex min-h-0 flex-col rounded-2xl rounded-bl-md bg-secondary px-4 py-2">
        {!chat && line("to", "To")}
        {!chat && line("subject", "Subject")}
        {seeing ? (
          <p className="max-h-72 overflow-y-auto py-1 whitespace-pre-wrap">
            {pieces!.map((p, i) => (p.kind === "same" ? p.text : p.kind === "added" ? <mark key={i} className="rounded-sm bg-primary/20 text-foreground">{p.text}</mark> : <del key={i} className="mr-1 text-muted-foreground/70">{p.text}</del>))}
          </p>
        ) : (
          <Textarea aria-label="The message" readOnly={!onChange} value={value.body} onChange={(e) => onChange?.({ ...value, body: e.target.value })} className="max-h-72 min-h-11 resize-none rounded-none border-0 bg-transparent px-0 py-1 text-base shadow-none focus-visible:ring-0 md:text-base dark:bg-transparent" />
        )}
      </div>
      {changed && (
        <Button variant="ghost" size="sm" className="-mt-2 h-9 self-start px-2 text-muted-foreground" onClick={() => setSeeing(!seeing)}>
          {seeing ? "Hide what changed" : "See what changed"}
        </Button>
      )}
    </>
  );
}

// the first word of what it does, when that's something one says yes to: "Yes, send email"
const VERBS = /^(send|post|reply|create|delete|update|pay|publish|share|book|cancel|remove|add|invite|merge|archive|schedule|submit|refund|upload|move|close|forward|make|press|file)\b/i;
const SENDS = /^(send|post|reply|forward)\b/i;

// An app action, word for word, before it's done. decide: their answer; said: with a no, what to change.
// more: beside the title. typed: there's no chat box under it, so there's a line of its own to say what to change
export function Allow({ approval: a, decide, more, typed, above }: { approval: Approval; decide: (d: "once" | "always" | "deny", input?: Json, said?: string) => void; more?: ReactNode; typed?: boolean; above?: string }) {
  const [d] = useState(() => draftOf(a.input, `${a.app} ${a.appName} ${a.action}`));
  const start: Words = { body: d?.body ?? "", to: d?.to, subject: d?.subject };
  const [words, setWords] = useState(start);
  const [all, setAll] = useState<Json | undefined>();
  const [dialog, confirm] = useConfirm(above);
  const name = `${a.action}|${d?.to}`;
  const [was] = useState(() => before.get(name));
  useEffect(() => void (d && before.set(name, d.body)), [d, name]);

  // its page has closed since: a new code is got once they're here to read it
  if (a.box?.old)
    return (
      <>
        <div className="flex items-center gap-3">
          <Round>
            <HashIcon />
          </Round>
          <div className="min-w-0 flex-1">
            <Title>Ready for a new code?</Title>
          </div>
          {more}
        </div>
        <Small>The last one is too old now.</Small>
        <Row>
          <Button className={wide} onClick={() => decide("once")} {...MAIN}>
            I&apos;m ready
          </Button>
        </Row>
      </>
    );
  if (a.box) return <CodeIn box={a.box} title={titleOf(a)} more={more} onSend={(code) => decide("once", { code })} onNew={() => decide("deny", undefined, a.box!.picture ? "I can't read it. Get a new picture." : "The code didn't come, or it's too old. Get a new one.")} />;

  if (a.job) return <StartCard title={titleOf(a)} pick={a.job.pick} more={more} onStart={(clients) => decide("once", clients && { clients })} onNo={() => decide("deny", undefined, "Not now.")} />;

  const title = titleOf(a).replace(/[.?]$/, "");
  const canEdit = !!a.editable && !!a.input && typeof a.input === "object" && !Array.isArray(a.input) && Object.keys(a.input).length > 0;
  const edited = !!d && (words.body.trim() !== start.body.trim() || words.to !== start.to || words.subject !== start.subject);
  // the action's input with their own fixes in place of Emplio's words
  const withEdits = (): Json => ({
    ...(a.input as Record<string, Json>),
    ...(edited && {
      [d.key]: d.html ? words.body.replace(/\n/g, "<br>") : words.body,
      ...(d.toField && words.to !== undefined && { [d.toField.key]: d.toField.list ? words.to.split(",").map((x) => x.trim()).filter(Boolean) : words.to }),
      ...(d.subjectField && words.subject !== undefined && { [d.subjectField.key]: words.subject }),
    }),
  });
  const yes = (input?: Json, always = false) => {
    before.delete(name);
    decide(always ? "always" : "once", input);
  };
  return (
    <>
      {dialog}
      <div className="flex shrink-0 items-center gap-3">
        {(!typed || a.logo) && <Round>{a.logo ? <AppLogo src={a.logo} className="size-6" /> : d ? <MessageCircleIcon /> : <SendIcon />}</Round>}
        <div className="min-w-0 flex-1">
          <Title>{d?.to && d.to.length < 40 && SENDS.test(title) ? `Send this to ${d.to}?` : `${title}?`}</Title>
        </div>
        {canEdit && (
          <Button variant="ghost" size="icon" className="size-11 shrink-0 rounded-full text-muted-foreground" aria-label="Change any of it" title="Change any of it" onClick={() => setAll(withEdits())}>
            <PencilIcon className="size-5" />
          </Button>
        )}
        {more}
      </div>
      <div className="flex min-h-0 flex-col gap-3 overflow-y-auto overscroll-contain">
        <Small>With {a.appName}</Small>
        {d ? <Message value={words} onChange={canEdit ? setWords : undefined} chat={d.chat} was={was} /> : a.picture ? (
          // a data address, not a file of ours
          // eslint-disable-next-line @next/next/no-img-element
          <img src={a.picture} alt={`The page, where "${title}" is`} className="max-h-[45dvh] w-full shrink-0 rounded-xl border object-contain" />
        ) : <Fields approval={a} />}
      </div>
      <Row>
      <Button className={wide} disabled={!!d && !words.body.trim()} onClick={() => yes(edited ? withEdits() : undefined)} {...MAIN}>
        {VERBS.test(title) && title.length < 26 ? `Yes, ${title[0]!.toLowerCase()}${title.slice(1)}` : "Yes, go ahead"}
      </Button>
      {!a.oneOff && (
        <Button
          variant="secondary"
          className={wide}
          onClick={() =>
            confirm({
              title: "Always allow this?",
              description: `${a.action.startsWith("browser.press_on_") ? `Emplio will press buttons like this on ${a.appName}` : `${title} in ${a.appName} will run`} without asking you from now on. You can undo this in Settings, under Always allowed.`,
              action: "Always allow",
              safe: true,
              onConfirm: () => yes(edited ? withEdits() : undefined, true),
            })
          }
        >
          Always allow
        </Button>
      )}
      <Quiet onClick={() => decide("deny", undefined, "No, don't do that. Ask me what to change.")}>No, change it</Quiet>
      </Row>
      {typed && <Reply hint="Or say what to change" tell={(t) => decide("deny", undefined, t)} />}
      <Dialog open={all !== undefined} onOpenChange={(o) => !o && setAll(undefined)}>
        <DialogContent className={cn("flex max-h-[85dvh] flex-col sm:max-w-lg", above)}>
          <DialogHeader>
            <DialogTitle>Change any of it</DialogTitle>
            <DialogDescription>{a.appName} gets what you leave here.</DialogDescription>
          </DialogHeader>
          <div className="-mx-4 min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-1">{all !== undefined && <InputEditor value={all} onChange={setAll} />}</div>
          <DialogFooter>
            <Button className={wide} onClick={() => (setAll(undefined), yes(all))}>
              Yes, with these changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// The cards that can share one: two or more plain ones, asked together. Money, deleting, filing and buttons on a site keep their own
export const together = (cards: Approval[]) => {
  const many = cards.filter((a) => a.together);
  return many.length > 1 ? many : [];
};
// all of them answered with one tap: yes to the ticked ones, no to the rest
export const answerAll = (cards: Approval[], yes: string[]) => api("/approvals", { allow: yes, deny: cards.map((a) => a.id).filter((id) => !yes.includes(id)) });

// Several things waiting for their OK, on one card (typed: on Home, under the job's own line): each opens to read, a tick taken off leaves it undone, and one tap does the rest
export function AllowAll({ approvals, answer, more, typed }: { approvals: Approval[]; answer: (yes: string[]) => void; more?: ReactNode; typed?: boolean }) {
  const [off, setOff] = useState<string[]>([]);
  const yes = approvals.filter((a) => !off.includes(a.id)).map((a) => a.id);
  return (
    <>
      <div className="flex shrink-0 items-center gap-3">
        {!typed && <Round><SendIcon /></Round>}
        <div className="min-w-0 flex-1">
          <Title>{`OK to do these ${approvals.length}?`}</Title>
        </div>
        {more}
      </div>
      <div className="flex min-h-0 flex-col divide-y overflow-y-auto overscroll-contain rounded-xl border bg-background">
        {approvals.map((a) => {
          const d = draftOf(a.input, `${a.app} ${a.appName} ${a.action}`);
          const title = titleOf(a);
          return (
            <Collapsible key={a.id} className="shrink-0">
              <div className="flex items-center gap-1 pl-3">
                <Checkbox aria-label={title} checked={!off.includes(a.id)} onCheckedChange={(on) => setOff((o) => (on ? o.filter((x) => x !== a.id) : [...o, a.id]))} className="size-5" />
                <CollapsibleTrigger render={<Button variant="ghost" className="group h-auto min-h-12 min-w-0 flex-1 justify-start gap-2 rounded-xl px-2 py-2 text-left text-base font-normal" />}>
                  <span className={cn("min-w-0 flex-1", off.includes(a.id) && "text-muted-foreground line-through")}>
                    <span className="block truncate font-medium">{d?.to && SENDS.test(title) ? `${title} to ${d.to}` : title}</span>
                    <span className="block truncate text-sm text-muted-foreground">{d?.subject ?? d?.body.split("\n")[0] ?? a.appName}</span>
                  </span>
                  <ChevronRightIcon className="shrink-0 text-muted-foreground transition-transform group-data-panel-open:rotate-90" />
                </CollapsibleTrigger>
              </div>
              <CollapsibleContent>
                <div className="flex flex-col gap-3 p-3 pt-1">
                  <Fields approval={a} />
                </div>
              </CollapsibleContent>
            </Collapsible>
          );
        })}
      </div>
      <Row>
        <Button className={wide} disabled={!yes.length} onClick={() => answer(yes)} {...MAIN}>
          {yes.length === approvals.length ? `Yes, do all ${yes.length}` : yes.length === 1 ? "Yes, do this one" : `Yes, do these ${yes.length}`}
        </Button>
        <Quiet onClick={() => answer([])}>No to all</Quiet>
      </Row>
    </>
  );
}

// Starting a job from a chat: their tap starts it. pick: who it's for, when they didn't say
function StartCard({ title, pick, more, onStart, onNo }: { title: string; pick?: { slug: string; name: string }[]; more?: ReactNode; onStart: (clients?: string[]) => void; onNo: () => void }) {
  // only one it could be for: ticked already
  const [on, setOn] = useState<string[]>(pick?.length === 1 ? [pick[0]!.slug] : []);
  const [q, setQ] = useState("");
  const shown = pick?.filter((c) => on.includes(c.slug) || c.name.toLowerCase().includes(q.trim().toLowerCase())) ?? [];
  return (
    <>
      <div className="flex shrink-0 items-center gap-3">
        <Round>
          <PlayIcon />
        </Round>
        <div className="min-w-0 flex-1">
          <Title>{`${title}?`}</Title>
        </div>
        {more}
      </div>
      {pick && (
        <>
          {pick.length > 8 && <Input aria-label="Search clients" placeholder="Search clients" value={q} onChange={(e) => setQ(e.target.value)} className="h-11 shrink-0 rounded-2xl px-4 text-base md:text-base" />}
          <div className="flex max-h-44 min-h-0 flex-wrap gap-2 overflow-y-auto overscroll-contain" role="group" aria-label="Who it's for">
            {shown.map((c) => (
              <Button key={c.slug} variant="outline" aria-pressed={on.includes(c.slug)} className={cn("h-auto min-h-11 max-w-full shrink rounded-2xl px-4 py-2 text-base whitespace-normal", on.includes(c.slug) && "border-primary! bg-primary/12! text-primary!")} onClick={() => setOn((s) => (s.includes(c.slug) ? s.filter((x) => x !== c.slug) : [...s, c.slug]))}>
                {on.includes(c.slug) && <CheckIcon />}
                {c.name}
              </Button>
            ))}
          </div>
        </>
      )}
      <Row>
        <Button className={wide} disabled={!!pick && !on.length} onClick={() => onStart(pick && on)} {...MAIN}>
          {pick && on.length > 1 ? `Start for ${on.length} clients` : "Start"}
        </Button>
        <Quiet onClick={onNo}>Not now</Quiet>
      </Row>
    </>
  );
}

// A code only they can read (sent to them, or in the picture): typed straight into the page, never seen by Emplio
function CodeIn({ box, title, more, onSend, onNew }: { box: NonNullable<Approval["box"]>; title: string; more?: ReactNode; onSend: (code: string) => void; onNew: () => void }) {
  const [text, setText] = useState("");
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) onSend(text.trim());
      }}
    >
      <div className="flex items-center gap-3">
        <Round>
          <HashIcon />
        </Round>
        <div className="min-w-0 flex-1">
          <Title>{title}</Title>
        </div>
        {more}
      </div>
      {/* a data address, not a file of ours */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {box.picture && <img src={box.picture} alt="The characters to type" className="max-h-28 w-full rounded-xl border bg-white object-contain p-2" />}
      <span className="relative">
        <Input
          aria-label={box.label}
          placeholder="Type it here"
          className="h-13 rounded-2xl bg-background px-13 text-center text-xl font-semibold tracking-[0.2em] placeholder:text-base placeholder:font-normal placeholder:tracking-normal md:text-xl"
          // a code texted to this very phone is offered above the keyboard
          autoComplete={box.picture ? "off" : "one-time-code"}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          maxLength={40}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        {text.trim() && (
          <Button type="submit" size="icon" className="absolute top-1.5 right-1.5 size-10 rounded-full" aria-label="Done">
            <ArrowUpIcon className="size-6" />
          </Button>
        )}
      </span>
      <Button type="button" variant="ghost" className="-my-1 h-11 self-center px-3 text-base text-muted-foreground" onClick={onNew}>
        {box.picture ? "I can't read it" : "New code"}
      </Button>
    </form>
  );
}

const OTHER = "Other";
const likely = (c: Ask) => {
  const options = c.options.filter((o) => !/^(other|something else|none of these)\.?$/i.test(o.trim()));
  const pick = c.pick !== undefined ? c.options[c.pick] : undefined;
  return pick && options.includes(pick) ? [pick, ...options.filter((o) => o !== pick)] : options;
};
const asked = (c: Ask) => c.question.replace(/\s*\(?(pick|choose|select) (all|any)( that apply)?\.?\)?$/i, "");
const CHANGES = /^(change|edit)\b/i;

// Emplio's questions, one at a time: a tap answers and the next comes up, with a way back. All of them go together after
// the last, as one message, "question answer" a line (ask-card.tsx reads it back)
// Laid out to be read (headings, a table, bold), not a message to send: shown that way, its marks never seen. They say what to
// change instead of typing in it
const isPage = (text = "") => /^#{1,6}\s|^\s*\|.*\|\s*$|\*\*\S/m.test(text);
function Page({ text }: { text: string }) {
  return (
    <div className="max-h-96 min-h-0 overflow-y-auto overscroll-contain rounded-2xl bg-muted px-4 py-3">
      <MessageResponse className="leading-relaxed [&_:is(h1,h2,h3)]:mt-4 [&_:is(h1,h2,h3)]:mb-1 [&_:is(h1,h2,h3)]:text-base [&_:is(h1,h2,h3)]:font-semibold [&_li]:my-0.5">{text}</MessageResponse>
    </div>
  );
}

export function Questions({ cards, from, tell, more, typed }: { cards: Ask[]; from?: string; tell: (text: string) => void; more?: ReactNode; typed?: boolean }) {
  const several = cards.length > 1;
  const [step, setStep] = useState(0);
  const [said, setSaid] = useState(() => cards.map(() => ""));
  // where any number can be picked: what's ticked, and their own words with it
  const [ticked, setTicked] = useState<string[][]>(() => cards.map(() => []));
  const [own, setOwn] = useState(() => cards.map(() => ""));
  const c = cards[step]!;
  // a draft to read, changed if they like
  const draft = several || isPage(c.text) ? undefined : c.text;
  const [text, setText] = useState(draft ?? "");
  const [was] = useState(() => before.get("ask"));
  useEffect(() => void (draft && before.set("ask", draft)), [draft]);
  // the second tap of a double one isn't an answer to the question that just came up
  const cameUp = useRef(0);
  const go = (to: number) => ((cameUp.current = Date.now()), setStep(to));
  const early = () => several && Date.now() - cameUp.current < 400;
  const answer = (a: string) => {
    if (early()) return;
    if (!several) return tell(a);
    const all = said.with(step, a.replace(/\s*\n\s*/g, " "));
    setSaid(all);
    if (step < cards.length - 1) go(step + 1);
    else tell(cards.map((x, i) => `${x.question} ${all[i]}`).join("\n"));
  };
  const options = likely(c);
  // a yes to a draft they fixed themselves: the fixed one goes with it
  const say = (o: string) => (!typed && opensFiles(o) && pickFiles()) || answer(draft && text.trim() !== draft.trim() && !/^(no|not|don'?t|skip|cancel)\b/i.test(o) ? `${o}, with my edits:\n\n${text}` : o);
  const changes = draft ? options.filter((o) => CHANGES.test(o)) : [];
  const ticks = ticked[step]!;
  const other = ticks.includes(OTHER);
  const chosen = [...options.filter((o) => ticks.includes(o)), ...(other ? [own[step]!.trim()] : [])];
  return (
    <>
      <div className="flex shrink-0 items-center gap-3">
        {step > 0 ? (
          <Button type="button" variant="ghost" size="icon" className="-ml-1.5 size-11 shrink-0 rounded-full text-muted-foreground" aria-label="Back to the question before" onClick={() => go(step - 1)}>
            <ArrowLeftIcon className="size-5" />
          </Button>
        ) : (
          // on Home the card's own head has it
          !typed && (
            <Round>
              <MessageCircleQuestionMarkIcon />
            </Round>
          )
        )}
        <div className="min-w-0 flex-1" role={several ? "status" : undefined}>
          {(from || several) && <Small>{[from, several && `Question ${step + 1} of ${cards.length}`].filter(Boolean).join(" · ")}</Small>}
          <Title>{asked(c)}</Title>
        </div>
        {more}
      </div>
      {draft ? (
        <div className="flex min-h-0 flex-col gap-3 overflow-y-auto overscroll-contain">
          <Message value={{ body: text }} onChange={(v) => setText(v.body)} was={was} chat />
        </div>
      ) : isPage(c.text) ? (
        <Page key={step} text={c.text!} />
      ) : (
        c.text && <p className="max-h-40 shrink-0 overflow-y-auto whitespace-pre-wrap text-muted-foreground">{c.text}</p>
      )}
      {c.multi && options.length > 0 ? (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (chosen.length && chosen.every(Boolean)) answer(chosen.join(", "));
          }}
        >
          <Row>
            {[...options, OTHER].map((o) => {
              const on = ticks.includes(o);
              return (
                <Button key={o} type="button" variant="outline" aria-pressed={on} className={cn(wide, on && "border-primary! bg-primary/12! text-primary!")} onClick={() => !early() && setTicked(ticked.with(step, on ? ticks.filter((t) => t !== o) : [...ticks, o]))}>
                  {on && <CheckIcon />}
                  {o}
                </Button>
              );
            })}
          </Row>
          {other && <Input autoFocus aria-label="Your answer" placeholder="Type your answer" maxLength={4000} className="h-11 rounded-2xl px-4 text-base md:text-base" value={own[step]!} onChange={(e) => setOwn(own.with(step, e.target.value))} />}
          {/* no button till it can be pressed: a grey one looks broken */}
          <div className="flex min-h-11 items-center">
            {chosen.length && chosen.every(Boolean) ? (
              <Button type="submit" className={wide} {...MAIN}>
                {step < cards.length - 1 ? "Next" : "Send"}
              </Button>
            ) : (
              <Small>{chosen.length ? "Type your answer above" : "Tap all that fit"}</Small>
            )}
          </div>
        </form>
      ) : (
        <>
          {options.length > 0 && (
            <Row>
              <Options of={options.filter((o) => !changes.includes(o))} tell={say} green on={said[step]} />
              {changes.map((o) => (
                <Quiet key={o} onClick={() => answer(o)}>
                  {o}
                </Quiet>
              ))}
            </Row>
          )}
          {/* files answer it: the chat box takes them, and the card stays till they're sent */}
          {!options.length && !typed && wantsFiles(c.question) && (
            <Row>
              <Button type="button" className={wide} onClick={pickFiles} {...MAIN}>
                <PaperclipIcon /> Attach files
              </Button>
            </Row>
          )}
          {(typed || several) && <Reply key={step} hint={options.length ? (draft ? "Or say what to change" : "Or type a reply") : "Your answer"} main={!options.length} tell={answer} was={options.includes(said[step]!) ? "" : said[step]} />}
        </>
      )}
    </>
  );
}

export type BarItem =
  | { kind: "approval"; key: string; approval: Approval }
  // several, answered with one tap
  | { kind: "approvals"; key: string; approvals: Approval[] }
  // from: the agent asking, when it isn't Emplio; reply: where its answer goes (an agent's own chat), else the chat
  | { kind: "ask"; key: string; cards: Ask[]; from?: string; reply?: (text: string) => void }
  // a sign-in it needs
  | { kind: "login"; key: string; card: SaveLoginCard; done: () => void }
  | { kind: "next"; key: string; card: NextStep };

// Places with their own Enter or typing (a dialog, a field other than the chat box): Cmd/Ctrl+Enter there isn't for the bar
const NOT_FOR_THE_BAR = '[role="dialog"], [role="alertdialog"], input, textarea:not([name="message"]), [contenteditable="true"]';

// What's waiting on the person in this chat, one thing at a time, in one place just above the chat box; typing there
// answers it too. The next step after a reply (next-step.ts) shows here as well, small.
export function AnswerBar({
  items,
  send,
  onNext,
  onCloseNext,
  onRoom,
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
  // classes for its dialogs, to sit above something over the page (the call, z-[60])
  above?: string;
  className?: string;
}) {
  const queryClient = useQueryClient();
  // answered here: kept out until the chat catches up, so an answered one doesn't flash back before its list reloads
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const forget = (key: string, back: boolean) =>
    setGone((g) => {
      const n = new Set(g);
      if (back) n.delete(key);
      else n.add(key);
      return n;
    });
  const [at, setAt] = useState<string | null>(null);
  const open = items.filter((i) => !gone.has(i.key) && !(i.kind === "approvals" && i.approvals.every((a) => gone.has(a.id))));
  const current = open.find((i) => i.key === at) ?? open[0];
  const index = current ? open.indexOf(current) : -1;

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
  const act = (run: () => void) => {
    if (!current) return;
    haptic("success");
    forget(current.key, false);
    run();
    setAt(null);
  };
  const go = (by: number) => open.length > 1 && setAt(open[(index + by + open.length) % open.length]!.key);
  const later = () => (open.length > 1 ? go(1) : current?.kind === "next" ? onCloseNext() : undefined);
  const main = () => box.current?.querySelector<HTMLButtonElement>("[data-main]:not(:disabled)")?.click();

  // Cmd/Ctrl+Enter takes the main answer, before the chat box sees it (it would send what's typed);
  // when nothing is being typed: L later (the next one), J/K move through what's waiting
  const keys = useRef<Record<string, () => void>>({});
  keys.current = current ? { l: later, j: () => go(1), k: () => go(-1) } : {};
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      const key = keys.current[e.key.toLowerCase()];
      const typing = (e.target as Element).closest?.('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="alertdialog"]');
      if (key && !typing && !e.metaKey && !e.ctrlKey && !e.altKey && !e.repeat) {
        e.preventDefault();
        key();
        return;
      }
      if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.repeat || e.isComposing || !box.current?.querySelector("[data-main]:not(:disabled)")) return;
      if ((e.target as Element).closest?.(NOT_FOR_THE_BAR)) return;
      e.preventDefault();
      e.stopPropagation();
      main();
    };
    window.addEventListener("keydown", press, true);
    return () => window.removeEventListener("keydown", press, true);
  }, []);

  if (!current) return null;
  const more = open.length > 1 && (
    <Button variant="ghost" type="button" className="-mr-2 h-11 shrink-0 gap-0.5 px-3 text-sm font-medium text-muted-foreground" aria-label="Next one" onClick={() => go(1)}>
      {index + 1} of {open.length}
      <ChevronRightIcon className="size-4" />
    </Button>
  );
  return (
    <div ref={box} className={className}>
      <Swipe onRight={main} onLeft={open.length > 1 || current.kind === "next" ? later : undefined}>
        <section key={current.key} className={cn("flex max-h-[min(40rem,66dvh)] flex-col gap-3 overflow-y-auto overscroll-contain rounded-3xl border bg-card p-4 text-base text-card-foreground shadow-lg duration-200 animate-in fade-in slide-in-from-bottom-3 motion-reduce:animate-none", current.kind !== "next" && "border-warning/60")}>
          {current.kind === "approval" && (
            <Allow
              approval={current.approval}
              more={more}
              above={above}
              decide={(decision, input, said) => {
                const a = current.approval;
                act(() =>
                  void api(`/approvals/${a.id}`, { decision, ...(input !== undefined && { input }), ...(said && { said }) })
                    .catch((e: Error) => {
                      // still waiting: back in the bar to answer again
                      forget(a.id, true);
                      toast.error(e.message || "Couldn't send your answer. Try again.");
                    })
                    .finally(() => void queryClient.invalidateQueries({ queryKey: approvalsQueryKey })),
                );
              }}
            />
          )}
          {current.kind === "approvals" && (
            <AllowAll
              approvals={current.approvals}
              more={more}
              answer={(yes) => {
                const { key, approvals } = current;
                // each too: they leave the list one by one as they're done
                const each = (back: boolean) => approvals.forEach((a) => forget(a.id, back));
                each(false);
                act(() =>
                  void answerAll(approvals, yes)
                    .catch((e: Error) => {
                      forget(key, true);
                      each(true);
                      toast.error(e.message || "Couldn't send your answer. Try again.");
                    })
                    .finally(() => void queryClient.invalidateQueries({ queryKey: approvalsQueryKey })),
                );
              }}
            />
          )}
          {current.kind === "ask" && <Questions cards={current.cards} from={current.from} more={more} typed={!!current.reply} tell={(t) => act(() => (current.reply ?? send)(t))} />}
          {current.kind === "login" && (
            <>
              <div className="flex shrink-0 items-center gap-3">
                <Round>
                  <LockIcon />
                </Round>
                <div className="min-w-0 flex-1">
                  {current.card.client && <Small>{current.card.client.name}</Small>}
                  <Title>{signInTitle(current.card)}</Title>
                </div>
                {more}
              </div>
              <SignInBoxes card={current.card} done={() => act(current.done)} />
            </>
          )}
          {current.kind === "next" && (
            <>
              <div className="flex shrink-0 items-start gap-2">
                <p className="min-w-0 flex-1 text-lg leading-snug font-semibold">{current.card.question}</p>
                <Button variant="ghost" size="icon" aria-label="Close" onClick={onCloseNext} className="-my-1.5 -mr-1.5 size-10 shrink-0 rounded-full text-muted-foreground">
                  <XIcon className="size-5" />
                </Button>
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                {current.card.buttons.map((b, i) => (
                  <Button key={b} variant={i ? "secondary" : "default"} className="h-auto min-h-11 max-w-full shrink rounded-2xl px-4 py-2 text-left text-base font-semibold whitespace-normal" onClick={() => (opensFiles(b) && pickFiles()) || act(() => onNext(b, current.card.question))} {...(!i && MAIN)}>
                    {b}
                  </Button>
                ))}
              </div>
            </>
          )}
        </section>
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
  const hint = dx > 0 ? "Yes" : "Later";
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
        <div className={`absolute inset-0 flex items-center rounded-3xl px-5 text-base font-semibold ${dx > 0 ? "justify-start bg-primary/15 text-primary" : "justify-end bg-muted text-muted-foreground"}`}>
          {allowed(dx) && hint}
        </div>
      )}
      <div style={{ transform: dx ? `translateX(${dx}px)` : undefined, transition: dx ? "none" : "transform 200ms ease-out" }}>{children}</div>
    </div>
  );
}
