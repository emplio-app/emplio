"use client";

// Emplio's message box: the chat's own (chat-view.tsx) and the same one at the foot of the app's pages (PageAsk), with
// / commands, @ mentions, quotes, files, folders and voice. useComposer holds what's in it, kept per draft key in this
// browser; Composer draws it.
import type { Mention, SentFrom } from "@emplio/shared";
import type { ChatStatus, FileUIPart } from "ai";
import { ArrowUpIcon, AtSignIcon, FileIcon, FolderIcon, MessageCircleIcon, PaperclipIcon, PhoneIcon, PlusIcon, SquareSlashIcon, UploadIcon } from "lucide-react";
import { startCall, useCall } from "@/components/chat/voice-call";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import {
  PromptInput,
  PromptInputButton,
  PromptInputHeader,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputTools,
} from "@/components/ai-elements/prompt-input";
import { AttachmentTray, SAY_FILES, SAY_META, SAY_TEXT, useAttachments } from "@/components/chat/attachments";
import { eraseMark, HighlightLayer } from "@/components/chat/highlight";
import { useMentionMenu } from "@/components/chat/mention-menu";
import { QuoteChips, withQuotes, type Quote } from "@/components/chat/quote";
import { useSkillMenu } from "@/components/chat/skill-menu";
import { VoiceInput, type VoiceLine } from "@/components/chat/voice-input";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { fetchChatEarly, useConversations } from "@/lib/api";
import { cn } from "@/lib/utils";
import { readDropped, zipFolder } from "@/lib/zip-folder";

// the parts of a draft that aren't text: replies being quoted, files already uploaded, @mentions linked
export const keptDraft = <T,>(key: string | null): T[] => {
  if (!key) return [];
  try {
    return JSON.parse(localStorage.getItem(key) ?? "[]");
  } catch {
    return [];
  }
};
export const keepDraft = (key: string | null, value: unknown[]) => {
  if (!key) return;
  try {
    if (value.length) localStorage.setItem(key, JSON.stringify(value));
    else localStorage.removeItem(key);
  } catch {}
};

// What's typed and not sent yet, kept under draftKey in this browser (null: not kept). The app shell renders nothing on
// the server, so reading it here is safe.
// ponytail: files still uploading when the box closes aren't kept
export function useComposer(draftKey: string | null) {
  const [input, setInput] = useState(() => {
    try {
      return (draftKey && localStorage.getItem(draftKey)) || "";
    } catch {
      return "";
    }
  });
  useEffect(() => {
    if (!draftKey) return;
    try {
      if (input.trim()) localStorage.setItem(draftKey, input);
      else localStorage.removeItem(draftKey);
    } catch {}
  }, [draftKey, input]);
  // parts of replies being answered, sent quoted at the start of the next message (quote.tsx)
  const [quotes, setQuotes] = useState(() => keptDraft<Quote>(draftKey && `${draftKey}:quotes`));
  useEffect(() => keepDraft(draftKey && `${draftKey}:quotes`, quotes), [draftKey, quotes]);
  const box = useRef<HTMLTextAreaElement>(null);
  const skillMenu = useSkillMenu(input, setInput);
  const mentionMenu = useMentionMenu(input, setInput, box);
  // a kept draft's @mentions stay linked
  useEffect(() => keptDraft<Mention>(draftKey && `${draftKey}:mentions`).forEach(mentionMenu.link), []); // eslint-disable-line react-hooks/exhaustive-deps -- once, as it opens
  const linked = JSON.stringify(mentionMenu.linked);
  useEffect(() => keepDraft(draftKey && `${draftKey}:mentions`, JSON.parse(linked)), [draftKey, linked]);
  const attachments = useAttachments(() => keptDraft<FileUIPart>(draftKey && `${draftKey}:files`));
  useEffect(() => keepDraft(draftKey && `${draftKey}:files`, attachments.items.flatMap((a) => (a.part ? [a.part] : []))), [draftKey, attachments.items]);
  // what to colour in the box: a known /command at the start, and the linked @mentions
  const command = skillMenu.command;
  const marks = [command ? `/${command}` : "", ...mentionMenu.linked.map((m) => `@${m.label}`)];
  const canSend = (!!input.trim() || attachments.ready || quotes.some((q) => q.note.trim())) && !attachments.uploading;
  // a whole folder goes as one zip with its sub-folders kept
  const addFolder = async (picked: Promise<{ file: File; path: string }[]>) => {
    const zip = await zipFolder(await picked, 100 * 1024 * 1024);
    if (zip) attachments.add([zip]);
    else toast.error("That folder is empty or over 100 MB");
  };
  // puts text in the box with the cursor at `at`, so the / or @ menu opens as if typed
  const typeIn = (text: string, at: number) => {
    setInput(text);
    mentionMenu.moveCaret(at);
    requestAnimationFrame(() => {
      box.current?.focus();
      box.current?.setSelectionRange(at, at);
    });
  };
  // what's in the box as a message, and the box emptied; null while there's nothing to send
  const take = (raw: string) => {
    if (attachments.uploading || (!raw.trim() && !attachments.ready && !quotes.some((q) => q.note.trim()))) return null;
    const message = { text: withQuotes(quotes, raw), files: attachments.take(), mentions: mentionMenu.linked, command };
    setInput("");
    setQuotes([]);
    mentionMenu.clear();
    return message;
  };
  return { input, setInput, quotes, setQuotes, attachments, skillMenu, mentionMenu, command, marks, canSend, box, addFolder, typeIn, take };
}

type Props = {
  c: ReturnType<typeof useComposer>;
  onSend: (text: string) => void;
  placeholder: string;
  // while a reply streams: stop when the box is empty, queue when there's something to send
  busy?: boolean;
  status?: ChatStatus;
  onStop?: () => void;
  // over the box, under the menus (the chat's agents at work)
  above?: React.ReactNode;
  autoFocus?: boolean;
  // room for a few lines (a new chat)
  roomy?: boolean;
  tip?: string;
  // an empty box offers a call in place of send
  onCall?: () => void;
};

export function Composer({ c, onSend, placeholder, busy = false, status, onStop, above, autoFocus, roomy, tip, onCall }: Props) {
  const { input, setInput, quotes, setQuotes, attachments, skillMenu, mentionMenu, marks, canSend, box, addFolder, typeIn } = c;
  // the box's text when the mic started: the words said go after it
  const voiceBase = useRef<string | null>(null);
  // while recording, or showing a voice error, the voice part gets its own line under the text
  const [voiceLine, setVoiceLine] = useState<VoiceLine>(null);
  // bumped on send: the old VoiceInput unmounts, which ends any dictation (mic off, socket closed)
  const [voiceKey, setVoiceKey] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  return (
    <div className="relative">
      {skillMenu.menu ?? mentionMenu.menu}
      {above}
    <PromptInput
      data-tip={tip}
      onSubmit={({ text }) => {
        // sending while dictating ends it; the words said so far are already in the box
        if (canSend) setVoiceKey((k) => k + 1);
        onSend(text);
      }}
      className="rounded-3xl shadow-sm transition-shadow focus-within:shadow-md [&_[data-slot=input-group]]:h-auto [&_[data-slot=input-group]]:flex-col [&_[data-slot=input-group]]:rounded-3xl [&_[data-slot=input-group]]:bg-card [&_[data-slot=input-group]]:ring-0! [&_[data-slot=input-group]]:focus-within:border-foreground/25"
    >
      {(attachments.items.length > 0 || quotes.length > 0) && (
        <PromptInputHeader className="p-0">
          {quotes.length > 0 && <QuoteChips quotes={quotes} onChange={setQuotes} />}
          {attachments.items.length > 0 && <AttachmentTray items={attachments.items} onRemove={attachments.remove} onRetry={attachments.retry} />}
        </PromptInputHeader>
      )}
      {/* + | text | mic and send. A new chat, a recording or a voice error puts mic and send on a line of their own
          under the text, so the text never changes width when voice starts or stops; the tools sit under the box */}
      <div className="grid w-full grid-cols-[auto_minmax(6rem,1fr)_auto] items-end">
      {/* on a phone a row under the box is wasted height: attach, skill and mention fold into one + in it */}
      {/* by the first line, not floating under a new chat's taller box */}
      <div className={cn("hidden h-12 items-center pl-2 pointer-coarse:flex", roomy && "self-start")} onMouseDown={(e) => e.preventDefault()}>
        <DropdownMenu>
          <DropdownMenuTrigger render={<PromptInputButton aria-label="More" className="rounded-full text-muted-foreground" />}>
            <PlusIcon className="size-5" />
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" sideOffset={10}>
            <DropdownMenuItem onClick={() => fileInput.current?.click()}>
              <PaperclipIcon /> Attach
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => typeIn(input.startsWith("/") ? input : `/${input}`, 1)}>
              <SquareSlashIcon /> Commands
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => {
                const text = `${input}${input && !/\s$/.test(input) ? " " : ""}@`;
                typeIn(text, text.length);
              }}
            >
              <AtSignIcon /> Mention
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {/* nothing typed yet while recording: no empty line over the bar until the first words come (not a new
          chat's, which keeps its shape) */}
      <div className={cn("relative col-start-2", voiceLine === "recording" && !input && !roomy && "hidden")}>
        <HighlightLayer text={input} marks={marks} />
        <PromptInputTextarea
          ref={box}
          value={input}
          onChange={(e) => setInput(e.currentTarget.value)}
          onKeyDown={(e) => {
            mentionMenu.onKeyDown(e);
            if (!e.defaultPrevented) skillMenu.onKeyDown(e);
            eraseMark(e, input, marks, setInput);
          }}
          onSelect={mentionMenu.onSelect}
          onPaste={(e) => {
            const files = [...e.clipboardData.files];
            if (!files.length) return;
            e.preventDefault();
            attachments.add(files);
          }}
          placeholder={placeholder}
          autoFocus={autoFocus}
          className={cn("px-5 py-3 text-[0.9rem] leading-6 placeholder:truncate pointer-coarse:px-1", roomy ? "min-h-12" : "min-h-0")}
        />
      </div>
        {/* mic and send share one row, centred on each other and on the first line of text */}
        {/* a press keeps the focus in the box: losing it dropped the keyboard and moved send from under the finger
            before it lifted, so a tap closed the keyboard without sending; the keyboard goes once it's sent */}
        <div className={cn("flex h-12 items-center justify-end gap-1 pr-2", (roomy || voiceLine) && "col-span-full row-start-2 pl-2")} onMouseDown={(e) => e.preventDefault()}>
        <div className={cn("flex", voiceLine && "min-w-0 pointer-coarse:flex-1")}>
          {/* what's said shows in the box as it's said, after whatever was typed before the mic started */}
          <VoiceInput
            key={voiceKey}
            onVoiceLine={setVoiceLine}
            onLive={(text) => {
              if (!text) voiceBase.current = input.trim();
              setInput([voiceBase.current ?? "", text].filter(Boolean).join(" "));
            }}
            onText={(text) => {
              const before = voiceBase.current ?? input.trim();
              voiceBase.current = null;
              setInput([before, text].filter(Boolean).join(" "));
            }}
          />
        </div>
        {/* not `disabled`: the input group fades itself out when anything inside is disabled */}
        {/* while a reply streams: stop when the box is empty, queue when there's something to send */}
        {onCall && !busy && !canSend ? (
          <button
            type="button"
            onClick={onCall}
            aria-label="Call Emplio"
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-primary pr-3.5 pl-3 text-sm font-medium text-primary-foreground transition hover:bg-primary/90 animate-in fade-in zoom-in-95 duration-150"
          >
            <PhoneIcon className="size-3.5" />
            Call
          </button>
        ) : (
        <PromptInputSubmit
          status={busy && !canSend ? status : undefined}
          onStop={onStop}
          aria-disabled={!busy && !canSend}
          aria-label={busy ? (canSend ? "Queue message" : "Stop") : "Send"}
          className="size-8 rounded-full aria-disabled:opacity-40"
        >
          {busy && !canSend ? undefined : <ArrowUpIcon className="size-4" />}
        </PromptInputSubmit>
        )}
        </div>
      </div>
    </PromptInput>
      {/* A press keeps the focus in the box. Losing it brings the phone's tab bar back at once, which moves these
          buttons out from under the finger before it lifts, and the tap is lost. */}
      <div className="mt-1 flex items-center justify-between gap-2 px-2 pointer-coarse:hidden" onMouseDown={(e) => e.preventDefault()}>
        <PromptInputTools>
          <input
            ref={fileInput}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              attachments.add([...(e.currentTarget.files ?? [])]);
              e.currentTarget.value = "";
            }}
          />
          {/* a browser picker takes files or a folder, never both, so the one clip asks which */}
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<PromptInputButton aria-label="Attach" className="rounded-full text-muted-foreground" />}
            >
              <PaperclipIcon className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="start">
              <DropdownMenuItem onClick={() => fileInput.current?.click()}>
                <FileIcon /> Files
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => folderInput.current?.click()}>
                <FolderIcon /> Folder
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {/* a whole folder goes as one zip with its sub-folders kept */}
          <input
            ref={folderInput}
            type="file"
            className="hidden"
            {...{ webkitdirectory: "" }}
            onChange={async (e) => {
              const picked = [...(e.currentTarget.files ?? [])].map((file) => ({ file, path: file.webkitRelativePath || file.name }));
              e.currentTarget.value = "";
              if (picked.length) await addFolder(Promise.resolve(picked));
            }}
          />
          {/* the same menus typing / or @ opens, for people who don't know to type them */}
          <PromptInputButton
            tooltip="Commands"
            aria-label="Commands"
            onClick={() => typeIn(input.startsWith("/") ? input : `/${input}`, 1)}
            className="rounded-full text-muted-foreground"
          >
            <SquareSlashIcon className="size-4" />
          </PromptInputButton>
          <PromptInputButton
            tooltip="Mention"
            aria-label="Mention"
            onClick={() => {
              const text = `${input}${input && !/\s$/.test(input) ? " " : ""}@`;
              typeIn(text, text.length);
            }}
            className="rounded-full text-muted-foreground"
          >
            <AtSignIcon className="size-4" />
          </PromptInputButton>
        </PromptInputTools>
        {/* only with a mouse or trackpad: on a touch screen (iPad too) Enter is a new line (prompt-input.tsx) */}
        <span className="hidden text-xs text-muted-foreground sm:pointer-fine:inline">Shift + Enter for a new line</span>
      </div>
    </div>
  );
}

// What's open on a page, for the box to start with its @mention and for Emplio to be told about (backend chat.ts
// sentFromNote). ref: its file under /work (a client's, project's, process's or note's), a task's id or a table's name.
export type Open = NonNullable<SentFrom["open"]>;
const mentionOf = (o: Open): Mention => ({
  kind: o.kind === "task" ? "task" : o.kind === "table" ? "table" : o.kind === "process" || o.kind === "note" ? "file" : "record",
  id: o.ref,
  label: o.title,
});

// Emplio's message box at the foot of a page, or of a side sheet (sheet): what's sent goes into the main chat, which
// opens and sends it (chat-view.tsx picks SAY_TEXT up) with a hidden note of where it was sent from. With a thing
// open, the box starts with its @mention, theirs to delete; that box isn't kept as a draft, the page's own is.
export function PageAsk({ open, sheet }: { open?: Open | null; sheet?: boolean }) {
  const page = usePathname().split("/")[1] ?? "";
  const key = open ? `${open.kind}:${open.ref}:${open.title}` : page;
  return <PageBox key={key} page={page} open={open ?? undefined} sheet={sheet} />;
}

// Each page puts the box over its own foot (AskFloat), centred on what it's about; a page with a thing open on it (a process, a note,
// a table) says so with useAskOpen, and the box starts with its @mention.
// ponytail: one page shows at a time, so one value is enough
let shown: Open | null = null;
const listeners = new Set<() => void>();
export function useAskOpen(open: Open | null | undefined) {
  const k = open ? `${open.kind}:${open.ref}:${open.title}` : "";
  useEffect(() => {
    shown = open ?? null;
    listeners.forEach((f) => f());
    return () => {
      shown = null;
      listeners.forEach((f) => f());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- k is open, by value
  }, [k]);
}
// the chat's box at its column's foot (chat-view.tsx): what scrolls above fades out under it
export const ASK_FOOT = "page-ask pointer-events-none relative z-10 -mt-6 shrink-0 bg-linear-to-t from-background from-70% to-transparent pt-6 pb-[max(0.75rem,var(--safe-bottom))] max-md:pb-3";
export function AskFloat({ className }: { className?: string }) {
  const open = useSyncExternalStore(
    (f) => (listeners.add(f), () => void listeners.delete(f)),
    () => shown,
    () => null,
  );
  const ref = useRef<HTMLDivElement>(null);
  // on a phone the box waits behind a round button, so the page keeps its height; tapping outside puts it away again
  const [opened, setOpened] = useState(false);
  useEffect(() => void (opened && ref.current?.querySelector("textarea")?.focus()), [opened]);
  // its height as --ask-h: a page's lists (.under-tabs, globals.css) end above it, so nothing stays hidden under it
  useEffect(() => {
    const el = ref.current;
    const set = (h: number) => document.documentElement.style.setProperty("--ask-h", `${h}px`);
    if (!el) return;
    const ro = new ResizeObserver(() => set(el.offsetHeight));
    ro.observe(el);
    return () => (ro.disconnect(), set(0));
  }, []);
  // floating over the page's foot on a soft fade, so what scrolls under it doesn't show through: the page keeps its whole height; on a phone, above the tabs
  return (
    <>
      {opened && <div aria-hidden className="fixed inset-0 z-20 bg-black/20 md:hidden" onClick={() => setOpened(false)} />}
      <div
        ref={ref}
        className={cn(
          "page-ask pointer-events-none absolute inset-x-0 bottom-0 z-20 bg-linear-to-t from-background from-55% via-background/80 via-75% to-transparent pt-8 pb-[max(0.75rem,var(--safe-bottom))] max-md:pb-[calc(var(--tabs-h)+0.75rem)]",
          !opened && "max-md:bg-none max-md:pt-0",
          className,
        )}
      >
        <div id="ask-slot" className={cn(!opened && "max-md:hidden")}>
          <PageAsk open={open} />
        </div>
        {!opened && (
          <div className="flex justify-end px-4 md:hidden">
            <button
              type="button"
              aria-label="Ask Emplio"
              onClick={() => setOpened(true)}
              className="pointer-events-auto grid size-14 place-items-center rounded-full bg-primary text-primary-foreground shadow-lg transition-transform active:scale-95"
            >
              <MessageCircleIcon className="size-6" />
            </button>
          </div>
        )}
      </div>
    </>
  );
}

// Files and folders dropped on a box (a folder as one zip). Its entries are read now: they're gone after the first await.
export function dropInto(c: ReturnType<typeof useComposer>, dt: DataTransfer) {
  const entries = [...dt.items].map((i) => i.webkitGetAsEntry());
  const plain = [...dt.files].filter((_, i) => !entries[i]?.isDirectory);
  if (plain.length) c.attachments.add(plain);
  for (const dir of entries.filter((x) => x?.isDirectory)) void c.addFolder(readDropped(dir!));
}

// what shows while files are dragged over a chat or a page
export function DropOverlay({ className }: { className: string }) {
  return (
    <div className={cn("pointer-events-none inset-0 z-50 flex items-center justify-center bg-background/90 md:bg-background/80 md:backdrop-blur-sm animate-in fade-in duration-150", className)}>
      <div className="flex flex-col items-center gap-3 rounded-xl border-2 border-dashed border-foreground/20 px-12 py-10 text-center">
        <UploadIcon className="size-6 text-muted-foreground" />
        <div className="font-medium">Drop files to attach</div>
        <div className="text-sm text-muted-foreground">Images, PDFs and text files up to 100 MB</div>
      </div>
    </div>
  );
}

// what each page's box asks about
const ABOUT: Record<string, string> = { today: "today", tasks: "your work", clients: "your clients", contacts: "your contacts", projects: "your projects", services: "your services", processes: "your processes", team: "your team", knowledge: "your notes", files: "your files", database: "your tables" };

function PageBox({ page, open, sheet }: { page: string; open?: Open; sheet?: boolean }) {
  const router = useRouter();
  const call = useCall();
  const calling = call.status === "connecting" || call.status === "live";
  const { data: conversations } = useConversations();
  const main = conversations?.find((x) => x.kind === "main");
  const c = useComposer(open ? null : `page_draft:${page}`);
  // the main chat loads while they type, so sending doesn't wait for it to open (chat-page.tsx)
  const typed = !!c.input.trim();
  useEffect(() => {
    if (typed && main) fetchChatEarly(main.id);
  }, [typed, main]);
  // files dropped anywhere on the page go in its box, as in a chat (the first box to see a drop takes it)
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    let depth = 0;
    const files = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files") && !e.defaultPrevented;
    const enter = (e: DragEvent) => files(e) && (depth++, setDragging(true));
    const leave = (e: DragEvent) => files(e) && --depth <= 0 && ((depth = 0), setDragging(false));
    const over = (e: DragEvent) => files(e) && e.preventDefault();
    const drop = (e: DragEvent) => {
      depth = 0;
      setDragging(false);
      if (!files(e)) return;
      e.preventDefault();
      dropInto(c, e.dataTransfer!);
    };
    const on = { dragenter: enter, dragleave: leave, dragover: over, drop } as const;
    for (const [k, f] of Object.entries(on)) document.addEventListener(k, f as EventListener);
    return () => { for (const [k, f] of Object.entries(on)) document.removeEventListener(k, f as EventListener); };
  });
  const send = (raw: string) => {
    const m = c.take(raw);
    if (!m) return;
    // about the thing that's open: the box says so in its placeholder, and what's sent carries its @mention
    if (open) {
      const at = mentionOf(open);
      if (!m.mentions.some((x) => x.id === at.id)) m.mentions = [...m.mentions, at];
      if (!m.text.includes(`@${at.label}`)) m.text = `@${at.label} ${m.text}`;
    }
    const from: SentFrom = { page, ...(open && { open }) };
    try {
      sessionStorage.setItem(SAY_TEXT, m.text.trim() || "Here are some files.");
      sessionStorage.setItem(SAY_FILES, JSON.stringify(m.files));
      sessionStorage.setItem(SAY_META, JSON.stringify({ mentions: m.mentions, command: m.command, from }));
    } catch {}
    if (main) fetchChatEarly(main.id);
    router.push(main ? `/chat/${main.id}` : "/chat");
  };
  const placeholder = open ? `Ask Emplio about ${open.title}…` : ABOUT[page] ? `Ask Emplio about ${ABOUT[page]}…` : "Ask Emplio anything…";
  // a new page's box writes its words in, left to right (globals.css .type-in), once: not again when it's emptied
  const [fresh, setFresh] = useState(!c.input);
  const box = (
    <div className={cn(fresh && "ask-type")} style={{ "--type-len": placeholder.length } as React.CSSProperties} onAnimationEnd={() => setFresh(false)}>
      <Composer
        c={c}
        onSend={send}
        placeholder={placeholder}
        // a call from a page is a call in the main chat
        onCall={main && !calling ? () => (void startCall(main.id), router.push(`/chat/${main.id}`)) : undefined}
      />
    </div>
  );
  return (
    <>
      {dragging && <DropOverlay className="fixed" />}
      {sheet ? (
        <div className="shrink-0 border-t px-3 pt-3 pb-[max(0.75rem,var(--safe-bottom))]">{box}</div>
      ) : (
        <div className="pointer-events-auto mx-auto w-full max-w-3xl px-4">{box}</div>
      )}
    </>
  );
}
