"use client";

import { copyText, uuid } from "@/lib/utils";
import { useChat } from "@ai-sdk/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type SaveLoginCard, loginSaved, CARD_DONE_PREFIX, AUTOMATION_PREFIX, TEST_DONE_PREFIX, BRIEF_PREFIX, CHECK_IN_PREFIX, LEARNED_PREFIX, REPORT_PREFIX, RESUMED_PREFIX, TASK_PREFIX, JOB_NOTE_PREFIX, JOBS_DONE_PREFIX, KEEP_TOOLS_PREFIX, keptNothing, SHOWN_PREFIX, WORKERS_DONE_PREFIX, FROM_EMPLIO, filledIn, isHidden, type Approval, type AskCard as AskCardData, type ChatJob, type Mention, type NextStep, type SentFrom, type JobSummary, type WorkingJob } from "@emplio/shared";
import { WebSocketChatTransport, type FileUIPart, type UIMessage } from "ai";
import { toast } from "sonner";

// Every chat talks over one shared connection (the server's /chat/ws): replies stream in on it, and opening a
// chat whose reply is still being written replays it and follows it live. Made here, not in lib/api.ts, so pages
// that only fetch (the website) don't load the chat's streaming code.
const chatTransport = new WebSocketChatTransport({
  url: `${API_URL}/chat/ws`,
  // the server loads history itself; only send what's new
  prepareSendMessagesRequest: ({ messages }) => ({ messages: messages.slice(-1) }),
});
onSignInChange.add(() => chatTransport.close());
import { onCall, typedOnCall, useCall } from "@/components/chat/voice-call";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  MicIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleHelpIcon,
  CopyIcon,
  CornerDownRightIcon,
  PaperclipIcon,
  PencilIcon,
  SendIcon,
  TriangleAlertIcon,
  XIcon,
  ArrowLeftIcon,
  RotateCcwIcon,
  SquareIcon,
} from "lucide-react";
import Link from "next/link";
import { useConfirm } from "@/components/confirm";
import { useRouter, useSearchParams } from "next/navigation";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { cn } from "@/lib/utils";
import {
  Message,
  MessageAction,
  MessageActions,
  MessageContent,
  MessageResponse,
} from "@/components/ai-elements/message";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { Spinner } from "@/components/ui/spinner";
import { useDraft } from "@/components/chat/draft";
import { Offers, WelcomeDialog } from "@/components/chat/first-run";
import { DoAgain } from "@/components/home/job-page";
import { RenameInput } from "@/components/chat/app-sidebar";
import { AssistantParts, doing, isStep, ThinkingLine } from "@/components/chat/tool-calls";
import { ChatSendContext } from "@/components/chat/connect-card";
import { InBarContext, ReplyContext } from "@/components/chat/ask-card";
import { BrowserChip, BrowserPanel, BrowserProvider, keepPanel, useLiveBrowser, type BrowserTab } from "@/components/chat/browser-panel";
import { WhereWorking } from "@/components/chat/where-working";
import { FilePanel, OpenFileProvider, type Shown } from "@/components/files/file-viewer";
import { AssistantReply, CLICK_PREFIX, userFacingText } from "@/components/chat/assistant-reply";
import { ApprovalsContext, stillWaiting } from "@/components/chat/approval-card";
import { BrowserStrip, useNarrow } from "@/components/chat/phone-browser";
import { AnswerBar, type BarItem } from "@/components/chat/answer-bar";
import { loginKey, savedWords, useLogins } from "@/components/logins/save-login";
import { SavedNotes } from "@/components/chat/saved-notes";
import { ReportButton } from "@/components/chat/report-reply";
import { aboutOpen, ASK_FOOT, Composer, DropOverlay, dropInto, keepDraft, keptDraft, useComposer } from "@/components/chat/composer";
import { MessageAttachments, SAY_FILES, SAY_META, SAY_TEXT } from "@/components/chat/attachments";
import { QuoteButton, QuotedText, addQuote } from "@/components/chat/quote";
import { DraftQuoteContext } from "@/components/chat/quote-draft";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { pausedNote, SeePlans, useCreditStatus } from "@cloud/client";
import { type Channels, channelsQueryKey } from "@/components/chat/channels-dialog";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { haptic } from "@/lib/haptics";
import { lastPage } from "@/lib/last-page";
import { canStop, stateOf, useStop } from "@/lib/recent";
import { RecentOnPhone } from "@/components/chat/recent";

// The server words the common failures for people (chat.ts replyError); anything else (a browser's "Failed to
// fetch", a JSON body) gets the general line.
const replyFailed = (message: string) =>
  message.includes("network connection") ? "Couldn't reach Emplio. Check your internet, then try again." :
  /^[A-Z][^{}<>]{10,300}\.$/.test(message.trim()) ? message.trim() : "Something went wrong while generating a reply.";
import {
  approvalsQueryKey,
  api,
  API_URL,
  conversationsQueryKey, tasksQueryKey,
  onSignInChange,
  useConversations,
  useMe,
  useRenameConversation,
  useTasks,
} from "@/lib/api";

// px: space above a pinned prompt, and the message list's bottom padding (py-8)
const PIN_GAP = 16;
const LIST_PADDING = 32;
// ms: a sent message rising into place
const RISE_MS = 500;
// a long chat opens with its latest turns drawn; reaching the top draws this many more
const TURNS_SHOWN = 12;

const textOf = (message: UIMessage) =>
  message.parts
    .filter((p) => p.type === "text")
    .map((p) => p.text)
    .join("\n\n");
const filesOf = (message: UIMessage) => message.parts.filter((p): p is FileUIPart => p.type === "file");
const commands = (message?: UIMessage) => message?.parts.filter((p) => p.type.startsWith("tool-") || p.type === "dynamic-tool").length ?? 0;

// command: the / skill or app the text starts with, picked from the menu (kept with the message for highlighting)
// steered: the running reply knows it's waiting, and ends after its current command so this goes in next
// from: sent from one of the app's pages (composer.tsx PageAsk), for the server's hidden note
type Queued = { id: string; text: string; files: FileUIPart[]; mentions?: Mention[]; command?: string; from?: SentFrom; steered?: boolean };

// the / command and @mentions a sent message was written with, to colour them in its bubble
const sentMarks = (message: UIMessage) => {
  const part = (type: string) => (message.parts.find((p) => p.type === type) as { data?: unknown } | undefined)?.data;
  const command = part("data-command");
  return [typeof command === "string" ? `/${command}` : "", ...((part("data-mentions") as Mention[] | undefined) ?? []).map((m) => `@${m.label}`)];
};
// where clicking a sent @mention goes: a note to the Knowledge page, a task to Tasks, a chat to that chat
const sentLinks = (message: UIMessage) =>
  Object.fromEntries(
    (((message.parts.find((p) => p.type === "data-mentions") as { data?: Mention[] } | undefined)?.data ?? []) as Mention[]).flatMap((m) =>
      m.kind === "file" || m.kind === "record"
        ? [[`@${m.label}`, `/knowledge?file=${encodeURIComponent(m.id)}`]]
        : m.kind === "chat"
          ? [[`@${m.label}`, `/chat/${m.id}`]]
          : m.kind === "task"
            ? [[`@${m.label}`, `/tasks?task=${m.id}`]]
            : m.kind === "agent"
              ? [[`@${m.label}`, "/team"]]
              : [],
    ),
  );

// after 9pm and before 6am it asks, rather than greets
function greeting(name?: string) {
  const hour = new Date().getHours();
  const [words, end] =
    hour < 4 ? ["Still up", "?"]
    : hour < 6 ? ["Up early", "?"]
    : hour < 12 ? ["Good morning", ""]
    : hour < 18 ? ["Good afternoon", ""]
    : hour < 21 ? ["Good evening", ""]
    : ["Working late", "?"];
  return `${words}${name ? `, ${name}` : ""}${end}`;
}

// job: this is a job's own chat (backend jobs.ts): its header names the agent, and it closes out of the sidebar
type Props = { id: string; title?: string; initialMessages: UIMessage[]; initialOlder?: string | null; isNew?: boolean; job?: ChatJob };


export function ChatView({ id, title, initialMessages, initialOlder, isNew, job }: Props) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const { data: me } = useMe();
  const { from } = useDraft();
  const { data: conversations } = useConversations();
  // Stop on a job line asks first (Dec 14): one tap shouldn't end work that's half done
  const [stopDialog, confirmStop] = useConfirm();
  // what's typed and not sent yet, kept per chat in this browser (one slot for the new-chat screen; composer.tsx)
  // after the first send the new chat is a real one, still on screen: its slot moves to its own id then (dispatch)
  const [draftKey, setDraftKey] = useState(`chat_draft:${isNew ? "new" : id}`);
  const composer = useComposer(draftKey);
  const { input, setInput, quotes, setQuotes, attachments, mentionMenu, box } = composer;
  // a kept draft opens with the cursor after it, ready to go on typing
  useEffect(() => {
    const box = document.querySelector<HTMLTextAreaElement>('textarea[name="message"]');
    box?.setSelectionRange(box.value.length, box.value.length);
  }, []);
  // /chat?file=company/x.md: the new chat with that file already @mentioned, cursor after it (Knowledge's
  // "Suggest a change"). On the URL, not once on open: the new-chat screen stays mounted between visits.
  const params = useSearchParams();
  const aboutFile = params.get("file");
  // &do=repeat: a process to start on a schedule (its automation is written from the chat)
  const verb = params.get("do") === "repeat" ? "Repeat" : "Change";
  useEffect(() => {
    if (!isNew || !aboutFile) return;
    const label = aboutFile.split("/").pop()!;
    const text = `${verb} @${label} `;
    mentionMenu.link({ kind: "file", id: aboutFile, label, detail: aboutFile.split("/").slice(0, -1).join("/") });
    setInput(text);
    requestAnimationFrame(() => {
      const box = document.querySelector<HTMLTextAreaElement>('textarea[name="message"]');
      box?.focus();
      box?.setSelectionRange(text.length, text.length);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- when a file is asked about
  }, [aboutFile]);
  const urlUpdated = useRef(!isNew);

  // the server is first summarising a long chat into notes (backend compact.ts), which takes a while
  const [summarizing, setSummarizing] = useState(false);
  // out of usage: the server's reply is why (credit.ts pausedReason), not a failure to retry
  const creditPaused = useCreditStatus().data?.paused;
  const { messages, setMessages, sendMessage, status, stop, regenerate, error, clearError, resumeStream } = useChat({
    id,
    messages: initialMessages,
    transport: chatTransport,
    // a reply still being written (sent before switching chats, from another tab or device): replay and follow it
    resume: !isNew,
    // about one redraw per streamed word (the server sends one every 25ms), so words fade in one by one
    // instead of in pairs; only the reply being written is drawn again
    throttle: 32,
    onData: (part) => {
      if (part.type === "data-summarizing") setSummarizing(!!part.data);
    },
    onFinish: ({ messages }) => {
      queryClient.invalidateQueries({ queryKey: conversationsQueryKey });
      // the AI title is generated alongside the first reply and can land a moment later
      if (messages.length <= 2)
        setTimeout(() => queryClient.invalidateQueries({ queryKey: conversationsQueryKey }), 2500);
    },
  });
  // the credit status may be from before the credit ran out: the server's refusal says so itself (credit.ts pausedReason)
  const paused = creditPaused || !!error?.message.includes("sort it out in Billing:");
  // and the sidebar's "% used" (checked once a minute) catches up now, not showing 99% beside the paused note
  useEffect(() => {
    if (paused && !creditPaused) queryClient.invalidateQueries({ queryKey: ["billing", "status"] });
  }, [paused, creditPaused, queryClient]);
  // a long chat comes in pages, latest first: `older` is what to ask for when scrolling reaches the top (null: all here)
  const [older, setOlder] = useState(initialOlder ?? null);
  const loadingOlder = useRef(false);
  const onScreen = useRef(0);
  useLayoutEffect(() => {
    onScreen.current = messages.length;
  }, [messages]);
  // a refresh from the server: as many as are on screen, so reading further back doesn't lose its place, and room for
  // what's new (too few and the newest would crowd out the message just sent, which then looks lost)
  const fetchChat = () =>
    api<{ messages: UIMessage[]; running: boolean; older: string | null }>(`/conversations/${id}${onScreen.current ? `?limit=${onScreen.current + 20}` : ""}`);

  // Leaving the chat stops following its reply (it goes on, and shows as unread when it ends unseen).
  const stopRef = useRef(stop);
  stopRef.current = stop;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  useEffect(() => () => void stopRef.current(), []);

  // Typing outside any text field (nothing focused, or a button or link) goes into the message box
  // (focused before the key lands, so it keeps the letter). Space on a button still presses it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      const el = document.activeElement as HTMLElement | null;
      if (el?.closest("input, textarea, select, [contenteditable]:not([contenteditable=false])")) return;
      if (e.key === " " && el && el !== document.body) return;
      if (document.querySelector("[role=dialog], [role=menu], [role=listbox]")) return;
      const box = document.querySelector<HTMLTextAreaElement>('textarea[name="message"]');
      box?.focus();
      box?.setSelectionRange(box.value.length, box.value.length);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // Once the server has created the conversation, show it in the sidebar right away.
  useEffect(() => {
    if (status === "streaming") queryClient.invalidateQueries({ queryKey: conversationsQueryKey });
  }, [status, queryClient]);

  const busy = status === "submitted" || status === "streaming";
  if (summarizing && !busy) setSummarizing(false);

  // A message or reply that came from elsewhere while this chat is open (Telegram, a task, a check-in): the
  // chat list's nudge shows it changed, so load what's new and follow a reply still being written.
  // a job's chat isn't in the chat list: its line in the jobs list (the sidebar's query) says the same
  const { data: jobList } = useQuery({ queryKey: ["jobs"], queryFn: () => api<JobSummary[]>("/jobs"), enabled: !!job });
  const summary = job ? jobList?.find((j) => j.chatId === id) : conversations?.find((c) => c.id === id);
  // nor is a task's own chat: its task says it. An answered card sets Emplio off again there by itself
  const { data: allTasks } = useTasks();
  const work = allTasks?.find((t) => t.workConversationId === id);
  const { dialog: stopJobDialog, stopTask, again, accept } = useStop();
  const change = summary ? `${summary.updatedAt}|${summary.running}` : work && `${work.updatedAt}|${work.replying}`;
  const seen = useRef(change);
  // bumped on every send: a load that started before it would wipe the sent message off the screen (a queued
  // message goes out the moment a reply ends, just as this loads), and follow the wrong reply
  const sends = useRef(0);

  // The connection was cut (a phone does this to an app in the background), but the reply goes on at the server:
  // no error. Once the app is back on screen, load what was written and follow the rest. The error only shows if
  // the server can't be reached after a few tries, or ended without replying. A message cut off on its way there is
  // sent again by itself, once: asked twice first, as one that did arrive takes a moment to be saved.
  const dropped = error instanceof TypeError && error.message.includes("network connection");
  const [gaveUpOn, setGaveUpOn] = useState<Error>();
  const reconnecting = dropped && gaveUpOn !== error;
  const tries = useRef(0);
  const resent = useRef<string>(undefined);
  // back from a drop: messages waiting in line go out as if the reply had just ended
  const recovered = useRef(false);
  useEffect(() => {
    if (status === "streaming") tries.current = 0;
  }, [status]);
  useEffect(() => {
    if (!dropped) return;
    let left = false;
    let loading = false;
    let missing = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const attempt = async () => {
      clearTimeout(timer);
      if (left || loading || document.hidden) return;
      if (tries.current++ >= 15) return setGaveUpOn(error);
      loading = true;
      const at = sends.current;
      try {
        // a new chat's first message cut off: the server has no such chat yet
        const d = await fetchChat().catch((e: { status?: number }) => {
          if (e.status === 404) return { messages: [] as UIMessage[], running: false, older: null };
          throw e;
        });
        if (left || sends.current !== at) return;
        const sent = messages.findLast((m) => m.role === "user");
        if (sent && !d.messages.some((m) => m.id === sent.id)) {
          if (++missing < 2) return void (timer = setTimeout(attempt, 2000));
          if (resent.current === sent.id || messages.at(-1) !== sent) return setGaveUpOn(error);
          resent.current = sent.id;
          return void regenerate();
        }
        setMessages(d.messages);
        setOlder(d.older);
        // no reply yet: one picked up after a restart has saved its message but takes a moment to start
        if (!d.running && d.messages.at(-1)?.role === "user") return void (timer = setTimeout(attempt, 2000));
        recovered.current = true;
        if (d.running) return void resumeStream();
        tries.current = 0;
        clearError();
      } catch {
        if (!left) timer = setTimeout(attempt, 2000);
      } finally {
        loading = false;
      }
    };
    void attempt();
    document.addEventListener("visibilitychange", attempt);
    window.addEventListener("online", attempt);
    return () => {
      left = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", attempt);
      window.removeEventListener("online", attempt);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each drop
  }, [error]);

  useEffect(() => {
    if (!change || busy || reconnecting || change === seen.current) return;
    const first = seen.current === undefined;
    seen.current = change;
    if (first) return;
    const at = sends.current;
    void fetchChat().then((d) => {
      if (sends.current !== at) return;
      setMessages(d.messages);
      setOlder(d.older);
      // after giving up on a drop: the reply came after all, so the error is out of date
      if (d.running) void resumeStream();
      else if (dropped && d.messages.at(-1)?.role === "assistant") clearError();
    });
  }, [change, busy, dropped, reconnecting, id, setMessages, resumeStream, clearError]);

  // Still waiting on a reply the server says is over (#56: after "Show Emplio how" the chat sat on "Thinking…" until
  // a reload): the chat list's nudge above is skipped while busy, so nothing else would end the wait. Give the
  // last words a moment to arrive, then, if the server agrees nothing is running, show what was saved.
  const ended = busy && (summary?.running ?? work?.replying) === false ? change : null;
  useEffect(() => {
    if (!ended) return;
    const at = sends.current;
    const t = setTimeout(async () => {
      const d = await fetchChat().catch(() => null);
      // a message just sent can still be waiting its turn (an agent's report reply took the chat first): not in
      // the load yet, so showing the load would wipe it
      const sent = messagesRef.current.findLast((m) => m.role === "user");
      if (!d || d.running || sends.current !== at || (sent && !d.messages.some((m) => m.id === sent.id))) return;
      await stopRef.current(); // stops following only; there's nothing left at the server to stop
      if (sends.current !== at) return; // stopping let a queued message go out
      setMessages(d.messages);
      setOlder(d.older);
    }, 3000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each ended reply
  }, [ended]);

  // Following a reply that has gone quiet here while the server's saved copy has moved on (#56: after "Show Emplio how"
  // the chat stopped at "Thinking…" while the work went on, until a reload): follow it again from where it is.
  // The saved copy trails the live one by up to 2s, so it being ahead means this chat lost the thread.
  useEffect(() => {
    if (!busy) return;
    const at = sends.current;
    const t = setTimeout(async () => {
      const d = await fetchChat().catch(() => null);
      if (!d?.running || sends.current !== at) return;
      const ours = messagesRef.current.at(-1);
      const theirs = d.messages.at(-1);
      // a message just sent and still waiting its turn isn't in the load: showing the load would wipe it
      const sent = messagesRef.current.findLast((m) => m.role === "user");
      if (sent && !d.messages.some((m) => m.id === sent.id)) return;
      if (theirs?.role !== "assistant" || (ours?.id === theirs.id && commands(theirs) <= commands(ours))) return;
      await stopRef.current(); // stops following only; the reply goes on at the server
      if (sends.current !== at) return;
      setMessages(d.messages);
      setOlder(d.older);
      void resumeStream();
    }, 10_000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 10s after the last thing that came in
  }, [busy && messages]);
  const empty = messages.length === 0;
  // a task's own chat before Emplio starts on it: the task, not a fresh chat's greeting
  const task = empty ? work : undefined;
  const startTask = useMutation({
    mutationFn: (taskId: string) => api(`/tasks/${taskId}/start`, {}),
    onSuccess: () => toast.success("Emplio started on it"),
    onError: (e) => toast.error(e instanceof Error ? e.message : "Couldn't start it"),
  });
  const call = useCall();
  const callChat = call.chatId;
  // the call screen is over this chat and shows its Allow card itself: the bar sits out, so one card answers, not two
  const callUp = call.expanded && callChat === id;
  // a job's chat: its line in the sidebar spins while it replies
  useEffect(() => {
    if (job) void queryClient.invalidateQueries({ queryKey: ["jobs"] });
  }, [job, status, queryClient]);
  // its agents at work (a strip over the message box) and their browsers: Emplio has none of its own, so theirs show
  // here, a tab each, the first time each opens
  const { data: working = [] } = useQuery({
    queryKey: ["working", id],
    queryFn: () => api<WorkingJob[]>(`/conversations/${id}/working`),
    enabled: !job,
    refetchInterval: 5_000,
  });
  // finished ones only come back for their still-open browser: not on the strip
  const busyJobs = useMemo(() => working.filter((w) => w.status !== "done"), [working]);
  const agentBrowsers = useMemo<BrowserTab[]>(() => working.filter((w) => w.browser).map((w) => ({ chatId: w.chatId, name: w.agent })), [working]);
  const [tab, setTab] = useState<string | null>(null);
  const seenTabs = useRef<Set<string> | null>(null);
  useEffect(() => {
    // ponytail: browsers already open when the chat loads don't pop up; a new one does
    const first = !seenTabs.current;
    seenTabs.current ??= new Set();
    for (const b of agentBrowsers) {
      if (seenTabs.current.has(b.chatId)) continue;
      seenTabs.current.add(b.chatId);
      if (first) continue;
      keepPanel(b.chatId, true);
      setTab(b.chatId);
    }
  }, [agentBrowsers]);
  const shownTab = agentBrowsers.find((b) => b.chatId === tab)?.chatId ?? agentBrowsers[0]?.chatId;
  const pickTab = useCallback((chatId: string) => {
    keepPanel(chatId, true);
    setTab(chatId);
  }, []);
  const browser = useLiveBrowser(shownTab ?? id, messages);
  const narrow = useNarrow();
  // a file the AI made, open in the side panel; one panel at a time: the browser showing puts the file away
  const [openFile, setOpenFile] = useState<Shown | null>(null);
  const showFile = useCallback((f: Shown) => {
    setOpenFile({ ...f, conversationId: id });
    browser.hide();
  }, [browser, id]);

  // kept like the draft: leaving the chat (its agents strip, another chat, a reload) mustn't drop what's waiting.
  // The reply it was told about may be gone by then, so each is told again.
  const [queue, setQueue] = useState<Queued[]>(() => keptDraft<Queued>(`${draftKey}:queue`).map((x) => ({ ...x, steered: false })));
  useEffect(() => keepDraft(`${draftKey}:queue`, queue), [draftKey, queue]);
  const [pinLatest, setPinLatest] = useState(false);

  // the new chat is a real one now (sent from, or called from): it moves to its own address, without remounting
  const becameReal = () => {
    if (!urlUpdated.current) {
      // swap the URL without remounting so the stream keeps going
      window.history.replaceState(null, "", `/chat/${id}`);
      urlUpdated.current = true;
      // what's typed or waiting from here on belongs to this chat, not to the next new one
      setDraftKey(`chat_draft:${id}`);
      try {
        for (const k of ["", ":quotes", ":files", ":mentions", ":queue"]) localStorage.removeItem(`chat_draft:new${k}`);
      } catch {}
      void queryClient.invalidateQueries({ queryKey: conversationsQueryKey });
    }
  };
  const dispatch = ({ text, files, mentions, command, from }: Omit<Queued, "id">) => {
    becameReal();
    sends.current++;
    clearError();
    // like WhatsApp: a sent message stays at the bottom with the reply growing under it, not lifted to the top
    // ponytail: pinning (pinLatest) left in place, off; delete it if nobody misses it
    // @mentions ride along as a data part, saved with the message (backend/src/mentions.ts); so does the page it was
    // sent from (backend chat.ts sentFromNote)
    if (mentions?.length || command || from)
      sendMessage({
        parts: [
          ...files,
          { type: "text", text },
          ...(mentions?.length ? [{ type: "data-mentions" as const, data: mentions }] : []),
          ...(command ? [{ type: "data-command" as const, data: command }] : []),
          ...(from ? [{ type: "data-sent-from" as const, data: from }] : []),
        ],
      });
    else sendMessage(text ? { text, files } : { files });
  };

  // What one of our pages left for the chat to send as it opens (Settings' "Brief your AI employee", the welcome page:
  // a new chat; Today's message box: the main chat)
  useEffect(() => {
    if (isNew && messages.length) return;
    // a tick later, and called off if the chat closes first: in development React opens every page twice, and
    // the first close stops (stopRef) the send it had just started, so nothing went out
    const later = setTimeout(() => {
      let say: string | null = null;
      let files: FileUIPart[] = [];
      // its @mentions, / command and page, from a page's message box (composer.tsx PageAsk)
      let meta: Pick<Queued, "mentions" | "command" | "from"> = {};
      try {
        say = sessionStorage.getItem(SAY_TEXT);
        if (!say) return;
        sessionStorage.removeItem(SAY_TEXT);
        files = JSON.parse(sessionStorage.getItem(SAY_FILES) ?? "[]");
        sessionStorage.removeItem(SAY_FILES);
        meta = JSON.parse(sessionStorage.getItem(SAY_META) ?? "{}");
        sessionStorage.removeItem(SAY_META);
      } catch {}
      // in line like a typed one: the effect below sends it once the chat is known to be idle (a reply may be running)
      if (say && isNew) dispatch({ text: say, files, ...meta });
      else if (say) {
        waited.current = true;
        enqueue({ id: uuid(), text: say, files, ...meta });
      }
    });
    return () => clearTimeout(later);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the chat opens
  }, []);

  // While a reply is in progress, new messages wait in line and go out one by one.
  const send = (raw: string) => {
    const taken = composer.take(raw);
    if (!taken) return;
    // a new chat's first message says which page they came from, and names what was open there
    const message = isNew && !messages.length ? { ...aboutOpen(taken, from?.open), from } : taken;
    haptic();
    // typed during a call here: Emplio's answer is to them, spoken like the rest
    if (onCall() && callChat === id) typedOnCall();
    if (busy || queue.length) enqueue({ id: uuid(), ...message });
    else dispatch(message);
    // on a phone the keyboard goes once it's sent, so the reply has the whole screen
    if (!matchMedia("(pointer: fine)").matches) box.current?.blur();
  };

  // Waiting in line, sent as their own message when the reply ends. The running reply is told, so it ends
  // after its current command instead of finishing the whole job first, and the next one carries on from there.
  const enqueue = (item: Queued) => setQueue((q) => [...q, item]);
  // also the ones left after the first is sent: the reply it starts is told about them in turn
  useEffect(() => {
    if (status !== "streaming") return;
    for (const item of queue.filter((x) => !x.steered))
      void api<{ ok: boolean }>(`/conversations/${id}/steer`, { id: item.id, text: item.text })
        .then((r) => r.ok && setQueue((q) => q.map((x) => (x.id === item.id ? { ...x, steered: true } : x))))
        .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once a reply is running, for each new one waiting
  }, [status, queue.length]);
  const unsteer = (item: Queued) => {
    if (item.steered) void api(`/conversations/${id}/steer/${item.id}`, undefined, "DELETE").catch(() => {});
  };

  // Send now: stop the reply where it is and send this one next.
  const sendNow = (item: Queued) => {
    setQueue((q) => [item, ...q.filter((x) => x.id !== item.id)]);
    stop();
    void api(`/conversations/${id}/stop`, { keepJobs: true }).catch(() => {});
  };

  // A message the app sends for the person (a connect card saying it's done), queued like a typed one.
  const sendText = (text: string) => {
    if (busy || queue.length) enqueue({ id: uuid(), text, files: [] });
    else dispatch({ text, files: [] });
  };

  // Drain only on the moment a reply finishes; a failed reply leaves the queue waiting for "Continue" or "Try again".
  const prevStatus = useRef(status);
  useEffect(() => {
    const wasBusy = prevStatus.current === "submitted" || prevStatus.current === "streaming" || (status === "ready" && recovered.current);
    prevStatus.current = status;
    if (status === "ready") recovered.current = false;
    if (!wasBusy || status !== "ready" || !queue.length) return;
    const [next, ...rest] = queue;
    // the new reply has to be told about the rest again (the effect above)
    setQueue(rest.map((x) => ({ ...x, steered: false })));
    dispatch(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- dispatch is recreated every render
  }, [status, queue]);

  // Back with messages left waiting and nothing running at the server: nothing will end to send them, so send now
  const waited = useRef(queue.length > 0);
  useEffect(() => {
    if (!waited.current || !summary || summary.running || busy || !queue.length) return;
    waited.current = false;
    const [next, ...rest] = queue;
    setQueue(rest);
    dispatch(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the chat is known to be idle
  }, [summary, busy, queue.length]);

  // Editing a sent message forks the chat there: the edit goes out after the message before it, the old
  // version stays a switch away ("‹ 1 / 2 ›"). Messages loaded from the server know their versions
  // (backend chat.ts loadMessages); the chat is reloaded once the edit's reply ends, so it knows them too.
  type Versions = { parentId?: string | null; versions?: string[]; createdAt?: string };
  const [editing, setEditing] = useState<string | null>(null);
  const forked = useRef(false);
  const reload = async () => {
    const d = await fetchChat();
    setMessages(d.messages);
    setOlder(d.older);
  };
  useEffect(() => {
    if (status !== "ready" || !forked.current) return;
    forked.current = false;
    void reload().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once the edit's reply ends
  }, [status]);
  // ponytail: a failed switch just doesn't happen; clicking again retries
  const showVersion = (versionId: string) =>
    api(`/conversations/${id}/head`, { at: versionId })
      .then(reload)
      .catch(() => {});
  const [editText, setEditText] = useState("");
  const saveEdit = async (message: UIMessage, i: number, text: string) => {
    // unchanged still goes: a new try at the same message
    if (!text.trim()) return setEditing(null);
    const meta = message.metadata as Versions | undefined;
    const parentId = meta?.parentId !== undefined ? meta.parentId : (messages[i - 1]?.id ?? null);
    // failed: the edit box stays open with their text, to save again
    if (!(await api(`/conversations/${id}/head`, { at: parentId, exact: true }).then(() => true, () => false))) return;
    setEditing(null);
    const part = (type: string) => (message.parts.find((p) => p.type === type) as { data?: unknown } | undefined)?.data;
    setMessages(messages.slice(0, i));
    forked.current = true;
    // a tapped answer left as it was keeps the question that goes with it, which the edit box doesn't show
    const sent = text === userFacingText(textOf(message)) ? textOf(message) : text;
    dispatch({ text: sent, files: filesOf(message), mentions: part("data-mentions") as Mention[] | undefined, command: part("data-command") as string | undefined });
  };

  // The closable card after each reply, made by a small model (backend chat.ts nextStep). Opening a chat, or the
  // server saying one was made (a reply this page didn't follow), shows the one kept; a reply followed here asks.
  const [nextStep, setNextStep] = useState<NextStep | null>(null);
  // How much of the chat the card floats over. Kept until the next send, so closing it or typing moves nothing.
  const [cardRoom, setCardRoom] = useState(0);
  const nextStepAfter = useRef(status);
  const lastRef = useRef<string | undefined>(undefined);
  const closedFor = useRef<string | undefined>(undefined);
  lastRef.current = messages.at(-1)?.id;
  useEffect(() => {
    const wasBusy = nextStepAfter.current === "submitted" || nextStepAfter.current === "streaming";
    nextStepAfter.current = status;
    if (status === "submitted" || status === "streaming") {
      setCardRoom(0);
      return setNextStep(null);
    }
    if (!wasBusy || status !== "ready" || queue.length) return;
    let current = true;
    api<{ card: NextStep | null; for?: string }>(`/conversations/${id}/next-step`)
      // only the card for the reply now last here: the server may not have saved this one yet
      .then((r) => current && setNextStep(r.for === lastRef.current ? r.card : null))
      .catch(() => {});
    return () => void (current = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on a reply finishing, not as the queue changes
  }, [status, id]);
  // one card, for the last reply only: a newer reply (an agent's work done while the card sat there) replaces it,
  // with its own card or none, so an old question never stays up
  const lastId = messages.at(-1)?.id;
  const { data: keptStep, dataUpdatedAt: keptAt } = useQuery({
    queryKey: ["next-step", id, lastId],
    queryFn: () => api<{ card: NextStep | null; for?: string }>(`/conversations/${id}/next-step?peek=1`),
    enabled: !isNew && status === "ready",
  });
  useEffect(() => {
    if (keptStep && status === "ready" && !queue.length) setNextStep(keptStep.for === lastRef.current && closedFor.current !== lastRef.current ? keptStep.card : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- when a kept card is read, not as the reply goes
  }, [keptAt]);
  // This chat's Allow cards as the server has them (approvals.ts): the ones still waiting sit above the chat box,
  // and each card in a reply reads its answer and outcome from here. Its live nudges refetch it (useLiveEvents).
  const { data: cards } = useQuery({ queryKey: [...approvalsQueryKey, id], queryFn: () => api<Approval[]>(`/conversations/${id}/approvals`) });
  const kept = useMemo(() => new Map((cards ?? []).map((a) => [a.id, a])), [cards]);
  const asks = (cards ?? []).filter(stillWaiting);
  // the room the cards took goes back when the last one is answered, so the reply isn't left with a gap under it
  const hadAsks = useRef(false);
  // Emplio's questions in its last reply (emplio ask), still unanswered: answered in the bar, not in the reply
  const last = messages.at(-1);
  const openAsks =
    last?.role === "assistant" && status === "ready"
      ? last.parts.flatMap((p) => (isStep(p.type) ? ((p as { output?: { asks?: AskCardData[] } }).output?.asks ?? []) : []))
      : [];
  const savedLogins = useLogins().data;
  // sign-ins it asked for in its last reply, not saved yet
  const openLogins =
    last?.role === "assistant" && savedLogins
      ? [...new Map(last.parts.flatMap((p) => (isStep(p.type) ? ((p as { output?: { logins?: SaveLoginCard[] } }).output?.logins ?? []) : [])).map((l) => [l.name, l])).values()].filter((l) => !loginSaved(l, savedLogins))
      : [];
  // what's waiting on the person, one at a time above the chat box: OKs always; a question until their answer is sent,
  // in sight as they type it; a next step, only an idea, till they type or wait on a reply
  const asking = !busy && !queue.length;
  const quiet = asking && !input && !attachments.items.length && !quotes.length;
  const barItems: BarItem[] = [
    ...asks.map((a) => ({ kind: "approval" as const, key: a.id, approval: a })),
    // an agent's questions: the answer goes into the agent's own chat and it carries on
    ...busyJobs.flatMap((w) =>
      w.status === "asking" && w.asks?.length
        ? [{
            kind: "ask" as const,
            key: `job-${w.id}-${w.asks[0]!.id}`,
            cards: w.asks,
            from: w.agent,
            reply: (text: string) =>
              void api(`/jobs/${w.id}/answer`, { text })
                .catch(() => toast.error(`Couldn't send your answer to ${w.agent}. Try again.`))
                .finally(() => void queryClient.invalidateQueries({ queryKey: ["working", id] })),
          }]
        : [],
    ),
    ...(status === "ready"
      ? openLogins.map((l, i) => ({
          kind: "login" as const,
          key: loginKey(l),
          card: l,
          // told once nothing else is asked: the answer to a question carries on too
          done: () => void (i === openLogins.length - 1 && !openAsks.length && handlers.current.sendText(savedWords(l))),
        }))
      : []),
    ...(asking && openAsks.length ? [{ kind: "ask" as const, key: openAsks[0]!.id, cards: openAsks }] : []),
    ...(quiet && !openAsks.length && !openLogins.length && nextStep ? [{ kind: "next" as const, key: `next-${lastId}`, card: nextStep }] : []),
  ];
  // the last reply's questions show as one line in the reply from the moment they're asked, even while the reply is
  // still being written: the card itself comes up in the bar once it ends (showing), so it never jumps from one to the other
  const lastAsks = last?.role === "assistant" ? last.parts.flatMap((p) => (isStep(p.type) ? ((p as { output?: { asks?: AskCardData[] } }).output?.asks ?? []) : [])) : [];
  const inBar = useMemo(
    () => Object.assign(new Set([...lastAsks.map((c) => c.id), ...openLogins.map(loginKey)]), { showing: asking && !!openAsks.length }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [asking, openAsks.length, lastAsks.map((c) => c.id).join(), openLogins.map(loginKey).join()],
  );
  useEffect(() => {
    if (hadAsks.current && !barItems.length) setCardRoom(0);
    hadAsks.current = !!barItems.length;
  }, [barItems.length]);
  // the bubble shows the button's words; Emplio also gets the question, since it didn't write the card itself
  const answerNextStep = (button: string, question: string) => {
    handlers.current.sendText(`${CLICK_PREFIX}${button}\nForm values: ${JSON.stringify({ question })}`);
    setNextStep(null);
  };
  // closed for now only: a reload (or coming back to the chat) shows it again
  // a draft shown as a quote in a reply (quote-draft.tsx): sent as it is, or quoted into the box to say what to change
  const draftActions = useMemo(
    () => ({
      send: (label: string, draft: string) => handlers.current.sendText(`${CLICK_PREFIX}${label}\nForm values: ${JSON.stringify({ draft })}`),
      change: (draft: string) => {
        setQuotes((q) => addQuote(q, draft));
        requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>("textarea[name=message]")?.focus());
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- handlers is a ref
    [setQuotes],
  );
  const closeNextStep = () => {
    closedFor.current = lastRef.current;
    setNextStep(null);
  };

  // Stopping means "hold on": queued messages come back into the composer instead of firing.
  const stopAll = () => {
    stop();
    // the server keeps going on its own unless told; this also saves what the agent changed so far
    void api(`/conversations/${id}/stop`, {}).then(() => queryClient.invalidateQueries({ queryKey: tasksQueryKey }), () => {});
    if (!queue.length) return;
    setInput((current) => [...queue.map((q) => q.text), current].filter(Boolean).join("\n\n"));
    attachments.restore(queue.flatMap((q) => q.files));
    setQueue([]);
  };

  const editQueued = (item: Queued) => {
    unsteer(item);
    setQueue((q) => q.filter((x) => x.id !== item.id));
    setInput((current) => [current, item.text].filter(Boolean).join("\n\n"));
    attachments.restore(item.files);
  };

  // drag files anywhere over the chat to attach them
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const hasFiles = (e: React.DragEvent) => e.dataTransfer.types.includes("Files");
  const dropZone = {
    onDragEnter: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      dragDepth.current += 1;
      setDragging(true);
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      dragDepth.current -= 1;
      if (dragDepth.current <= 0) setDragging(false);
    },
    onDragOver: (e: React.DragEvent) => hasFiles(e) && e.preventDefault(),
    // capture phase, so the prompt input's own (unused) attachment handling never sees the drop
    onDropCapture: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      dragDepth.current = 0;
      setDragging(false);
      dropInto(composer, e.dataTransfer);
    },
  };

  // Like Claude/ChatGPT: a just-sent prompt scrolls to the top and the reply fills in below it.
  // The latest turn is made at least one viewport tall so there's room to scroll it up.
  const scrollRef = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  // when a just-sent prompt was scrolled to the top: for a moment after, size changes keep it there
  const pinnedAt = useRef(0);
  // the content's slide now running: following a reply, or a just-sent message rising
  const glide = useRef<Animation>(undefined);
  const lastUserIdx = messages.findLastIndex((m) => m.role === "user" && !isHidden(m));
  const contentRef = useRef<HTMLDivElement>(null);
  // reading at the very end of an opened chat (not a just-sent prompt): the end stays in view as what's
  // there finishes drawing (code highlighting, images, diagrams), not just the instant it was opened
  const stuck = useRef(true);
  // the chat's height as last settled: a scroll while it differs is the browser fitting a resize
  const viewHeight = useRef(0);
  // the slide below is for a reply streaming in, not a block they opened or closed: that grows upward in place
  const following = useRef(false);
  following.current = busy;

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    // The bottom stays put when the view changes height (the phone keyboard opening or closing), so what was
    // just above the composer still is. Kept as the distance from the end: a view growing (the keyboard going)
    // first has the browser pull the position back to fit, and its scroll event isn't theirs (checkBottom).
    let height = (viewHeight.current = el.clientHeight);
    let below = el.scrollHeight - el.scrollTop - height;
    // Following a reply as it streams: the end is reached at once and the content slides the new lines up into
    // place, the same way a sent prompt glides (a transform, on the graphics chip, smooth while the page is busy
    // drawing the reply; scrolling there bit by bit moved in jumps). A slide still running carries on from where
    // it is, plus what was just added.
    // ponytail: a tap or key in the last second means the change is theirs (a block opening, its content loading)
    let touched = 0;
    const touch = () => void (touched = Date.now());
    const follow = () => {
      const content = contentRef.current;
      const from = el.scrollTop;
      el.scrollTop = el.scrollHeight;
      const added = el.scrollTop - from;
      if (!content || added <= 0 || added > height || !following.current || Date.now() - touched < 1000 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      // a slide still running (a send's rise included) carries on from where it is, at the send's slower pace
      const running = glide.current?.playState === "running";
      const left = running ? new DOMMatrix(getComputedStyle(content).transform).m42 : 0;
      glide.current?.cancel();
      glide.current = content.animate({ transform: [`translateY(${left + added}px)`, "none"] }, { duration: running ? RISE_MS : 220, easing: "cubic-bezier(0.33, 1, 0.68, 1)" });
    };
    const keep = () => void (el.clientHeight === height && (below = el.scrollHeight - el.scrollTop - height));
    const observer = new ResizeObserver(() => {
      const pin = Date.now() - pinnedAt.current < 1500 && el.querySelector<HTMLElement>("[data-pin]");
      // a message being edited stays in view while the keyboard opens and the box grows: not the end of the chat
      const editBox = el.querySelector<HTMLElement>("[data-editing]");
      // ponytail: a phone's composer and keyboard settle right after sending
      if (editBox) editBox.scrollIntoView({ block: "nearest" });
      else if (pin) el.scrollTop = pin.offsetTop - PIN_GAP;
      else if (stuck.current) {
        // the view itself changed size (the keyboard): straight there
        if (el.clientHeight === height) follow();
        else el.scrollTop = el.scrollHeight;
      }
      // only when it did change: setting the position, even to the same value, ends a flick on an iPhone
      else if (el.clientHeight !== height) el.scrollTop = el.scrollHeight - el.clientHeight - below;
      height = viewHeight.current = el.clientHeight;
      keep();
      // a CSS value, not React state: redrawing every message on each step of the keyboard rising lagged it
      el.style.setProperty("--chat-h", `${height}px`);
    });
    observer.observe(el);
    if (contentRef.current) observer.observe(contentRef.current);
    el.addEventListener("scroll", keep, { passive: true });
    el.addEventListener("pointerdown", touch, { passive: true });
    el.addEventListener("keydown", touch);
    return () => (
      observer.disconnect(),
      el.removeEventListener("scroll", keep),
      el.removeEventListener("pointerdown", touch),
      el.removeEventListener("keydown", touch),
      glide.current?.cancel()
    );
  }, [empty]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (!pinLatest) {
      // opened from a search result (#m-<id>): show that message, briefly marked; otherwise the latest
      const hit = location.hash.startsWith("#m-") ? document.getElementById(decodeURIComponent(location.hash.slice(1))) : null;
      if (!hit) {
        stuck.current = true;
        const from = el.scrollTop;
        el.scrollTop = el.scrollHeight;
        // one they just sent (typed, a button, a suggestion): the whole chat glides up to make room, like WhatsApp.
        // Measured before the chat's own resize handling jumps to the end (this is a layout effect)
        const moved = Math.min(el.scrollTop - from, el.clientHeight);
        if (!sends.current || moved <= 0 || !contentRef.current || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        glide.current?.cancel();
        glide.current = contentRef.current.animate({ transform: [`translateY(${moved}px)`, "none"] }, { duration: RISE_MS, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
        return;
      }
      el.scrollTop += hit.getBoundingClientRect().top - el.getBoundingClientRect().top - PIN_GAP;
      hit.classList.add("rounded-xl", "ring-2", "ring-primary/40", "ring-offset-4", "ring-offset-background");
      setTimeout(() => hit.classList.remove("ring-2"), 2500);
      return;
    }
    const pin = el.querySelector<HTMLElement>("[data-pin]");
    if (!pin) return;
    pinnedAt.current = Date.now();
    // its place is the end (the turn fills the screen): the reply is followed once it outgrows it
    stuck.current = true;
    // Go there at once and slide the content the rest of the way. Moving it (a transform) runs on the graphics
    // chip, so it stays smooth while the page is busy drawing the new message; setting scrollTop every frame, or
    // behavior: "smooth" on a phone, waits its turn behind that work and moves in jumps.
    const from = el.scrollTop;
    el.scrollTop = pin.offsetTop - PIN_GAP;
    const moved = el.scrollTop - from;
    if (!moved || !contentRef.current || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // from a long way up it starts a screen and a half away: a very tall slide is only a blur
    const most = el.clientHeight * 1.5;
    const slide = contentRef.current.animate(
      { transform: [`translateY(${Math.max(-most, Math.min(most, moved))}px)`, "none"] },
      { duration: 450, easing: "cubic-bezier(0.33, 1, 0.68, 1)" },
    );
    return () => slide.cancel();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when a new prompt lands
  }, [lastUserIdx]);

  // one block per prompt + its reply; stable keys so earlier turns never remount (and jump) on send
  const turns: { key: string; start: number; items: UIMessage[] }[] = [];
  messages.forEach((m, i) => {
    // a hidden nudge (shared isHidden) carries on the turn before it
    if ((m.role === "user" && !isHidden(m)) || turns.length === 0) turns.push({ key: m.id, start: i, items: [] });
    turns[turns.length - 1].items.push(m);
  });
  // opened from a search result: all of it, so the message is there to show
  const [shown, setShown] = useState(() => (location.hash.startsWith("#m-") ? Infinity : TURNS_SHOWN));
  const heightBefore = useRef(0);
  const topBefore = useRef(0);
  const lastScroll = useRef(0);
  const drawingEarlier = useRef(false);
  // Earlier turns go in once the list has stopped moving: keeping the place after they're in sets the position,
  // which ends a flick on an iPhone.
  const whenStill = (fn: () => void) => {
    const wait = lastScroll.current + 150 - Date.now();
    if (wait > 0) setTimeout(() => whenStill(fn), wait);
    else fn();
  };
  const keepPlace = () => {
    heightBefore.current = scrollRef.current?.scrollHeight ?? 0;
    topBefore.current = scrollRef.current?.scrollTop ?? 0;
  };
  const drawEarlier = () => {
    drawingEarlier.current = false;
    const el = scrollRef.current;
    if (!el || el.scrollTop >= el.clientHeight * 2) return;
    if (shown < turns.length) {
      keepPlace();
      setShown((n) => n + TURNS_SHOWN);
    } else if (older && !loadingOlder.current) {
      // everything here is drawn: the next messages back, from the server
      loadingOlder.current = true;
      void api<{ messages: UIMessage[]; older: string | null }>(`/conversations/${id}?before=${encodeURIComponent(older)}`)
        .then((d) =>
          whenStill(() => {
            keepPlace();
            setMessages((now) => [...d.messages.filter((m) => !now.some((n) => n.id === m.id)), ...now]);
            setOlder(d.older);
            setShown((n) => n + TURNS_SHOWN);
            loadingOlder.current = false;
          }),
        )
        // ponytail: scrolling again retries
        .catch(() => (loadingOlder.current = false));
    }
  };
  // The card floats over the chat, so the message area keeps its size. Only when it would cover the end of the
  // reply does the chat move, once and by just enough.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const last = document.getElementById(`m-${messages.at(-1)?.id}`);
    if (!cardRoom || !el || !last) return;
    const bottom = el.getBoundingClientRect().bottom;
    const end = last.getBoundingClientRect().bottom;
    // past the bottom edge: they've scrolled up to read something else
    if (end <= bottom && end > bottom - cardRoom) el.scrollBy({ top: end - bottom + cardRoom, behavior: "smooth" });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the card arrives
  }, [cardRoom]);

  // Following the end while a reply streams, like the thinking box: reaching the end sticks to it, and only moving
  // up lets go. A reply growing below doesn't, so a long one keeps coming into view while they're at the end, and
  // stays put once they've scrolled up to read. After a send the turn is a screen tall, so the end is the prompt's
  // place at the top until the reply outgrows it.
  const lastTop = useRef(0);
  const checkBottom = () => {
    const el = scrollRef.current;
    if (!el || el.clientHeight !== viewHeight.current) return;
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    setAtBottom(gap < 80 + cardRoom);
    if (gap < 2) stuck.current = true;
    else if (el.scrollTop < lastTop.current) stuck.current = false;
    lastTop.current = el.scrollTop;
    // two screens ahead, so a pause in scrolling has them ready before the top is reached
    if (el.scrollTop >= el.clientHeight * 2 || drawingEarlier.current) return;
    drawingEarlier.current = true;
    whenStill(drawEarlier);
  };
  // earlier turns drawn in above: stay on what was being read
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && heightBefore.current) el.scrollTop = topBefore.current + el.scrollHeight - heightBefore.current;
    heightBefore.current = 0;
  }, [shown]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- as messages come in (and a short start fills the screen)
  useEffect(checkBottom, [messages]);

  // same slot the reply text renders in, so it doesn't jump when the first words arrive. A step's label is keyed
  // by its words, so a new step writes itself in (globals.css .type-in); "Thinking…" just appears, as it moves
  // between the waiting line and the reply without changing
  const thinking = (message?: UIMessage) => {
    const now = summarizing ? "Summarizing the conversation…" : doing(message);
    if (!now) return null;
    // a job just started, with nothing said or done yet: its model reads for a few seconds first
    if (now === "Thinking…" && work?.job && messages.filter((m) => m.role === "user").length === 1 && !message?.parts.some((p) => isStep(p.type))) return <ThinkingLine text="Reading how to do this…" />;
    if (now === "Thinking…") return <ThinkingLine text={now} />;
    return (
      <div key={now} className="type-in" style={{ "--type-len": now.length } as React.CSSProperties}>
        <ThinkingLine text={now} />
      </div>
    );
  };

  const renderMessage = (message: UIMessage, i: number) => {
    const text = textOf(message);
    // the run after a job's report that keeps reusable steps: a line for it, and nothing for its "kept nothing"
    const keeping = text.startsWith(FROM_EMPLIO + KEEP_TOOLS_PREFIX);
    if ((isHidden(message) && !keeping) || (message.role === "assistant" && keptNothing(text))) return null;
    const isLast = i === messages.length - 1;
    // when it was said, where the chat picks up after a while or the AI wrote on its own (a check-in, a task's
    // result): the main chat is weeks long, and otherwise reads as one message
    const at = (m?: UIMessage) => (m?.metadata as Versions | undefined)?.createdAt;
    const prev = messages[i - 1];
    const stamp =
      at(message) &&
      (!prev ||
        (message.role === "assistant" && prev.role !== "user") ||
        new Date(at(message)!).getTime() - new Date(at(prev) ?? 0).getTime() > 3_600_000)
        ? when(new Date(at(message)!))
        : null;
    // how a card went, told to the task that waited on it: the card says it already
    if (message.role === "user" && text.startsWith(CARD_DONE_PREFIX)) return null;
    // instructions for the agent (a check-in, an automation, a task) or jobs' late reports: just say what happened
    const DIVIDERS = [
      [CHECK_IN_PREFIX, "Check-in"],
      [BRIEF_PREFIX, "Morning brief"],
      [REPORT_PREFIX, "End-of-day report"],
      [JOBS_DONE_PREFIX, "Work finished"],
      [SHOWN_PREFIX, "You showed Emplio how"],
      [JOB_NOTE_PREFIX, "Message from Emplio's work"],
      [WORKERS_DONE_PREFIX, "Work finished"],
      [RESUMED_PREFIX, "Picked up after a restart"],
      [AUTOMATION_PREFIX, "Automation started"],
      [TEST_DONE_PREFIX, "Automation tested"],
      [TASK_PREFIX, "Started"],
      [FROM_EMPLIO + KEEP_TOOLS_PREFIX, "Saving steps to reuse next time"],
    ];
    // and a skill review's note of what it saved, as one line
    // which work: each report opens `<id> "<name>" (<agent>): <status>, N actions` (backend jobs.ts)
    const finished = text.startsWith(JOBS_DONE_PREFIX) ? [...text.matchAll(/^[0-9a-f]{4,} "(.+)"(?: \((.+?)\))?: \w+, \d+ actions$/gm)].map(([, name, agent]) =>
          // a job that carried on keeps its first name, so the agent says whose it was
          agent ? `${agent.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())}: ${name}` : name,
        ) : [];
    const divider =
      message.role === "user"
        ? finished.length
          ? `Work finished: ${finished.join(", ")}`
          : (DIVIDERS.find(([p]) => text.startsWith(p!))?.[1] ?? null)
        : text.startsWith(LEARNED_PREFIX) && `Learned: ${text.slice(LEARNED_PREFIX.length).split("\n")[0]}`;
    const line = (label: string, key?: string, id?: string) => (
      <div key={key} id={id} className="flex items-center gap-3 text-xs text-muted-foreground">
        <span className="h-px min-w-6 flex-1 bg-border" />
        <span className="max-w-[80%] truncate">{label}</span>
        <span className="h-px min-w-6 flex-1 bg-border" />
      </div>
    );
    // a job opens with what it was started with
    if (work?.job && i === 0 && text.startsWith(TASK_PREFIX))
      return (
        <Fragment key={message.id}>
          {line(stamp ? `${divider} · ${stamp}` : `${divider}`, undefined, `m-${message.id}`)}
          <JobCard title={work.title} client={work.clientName} filled={filledIn(text)} />
        </Fragment>
      );
    if (divider) return line(stamp ? `${divider} · ${stamp}` : divider, message.id, `m-${message.id}`);
    // in a job's chat: what Emplio told it, labelled, beside what the person wrote to it themselves
    const fromEmplio = message.role === "user" && text.startsWith(FROM_EMPLIO);
    return (
      <Fragment key={message.id}>
      {stamp && line(stamp)}
      <Message
        key={message.id}
        id={`m-${message.id}`}
        from={message.role}
        // its buttons hang below it (UserMessageActions) without pushing the reply down
        className={message.role === "user" ? "relative" : undefined}
        data-pin={i === lastUserIdx || undefined}
      >
        {fromEmplio && <span className="self-end text-xs text-muted-foreground">Emplio</span>}
        {message.role === "user" && message.parts.some((p) => p.type === "data-voice") && (
          <span className="flex items-center gap-1 self-end text-xs text-muted-foreground">
            <MicIcon className="size-3" />
            Said on a call
          </span>
        )}
        {message.role === "user" && <MessageAttachments parts={filesOf(message)} />}
        {editing === message.id ? (
          <div data-editing className="flex w-full max-w-[80%] flex-col gap-2 self-end rounded-xl border bg-card p-3">
            <textarea
              autoFocus
              // cursor after the text, ready to go on typing
              onFocus={(e) => e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length)}
              value={editText}
              onChange={(e) => setEditText(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setEditing(null);
                // Enter is a new line here; on a phone, which has no Command key, only the Send button sends
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void handlers.current.saveEdit(message, i, editText);
                }
              }}
              rows={Math.min(10, editText.split("\n").length + 1)}
              className="w-full resize-none bg-transparent text-[0.9rem] outline-none"
            />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button size="sm" onClick={() => void handlers.current.saveEdit(message, i, editText)}>
                Send
              </Button>
            </div>
          </div>
        ) : (message.role === "assistant" || text) && (
          <MessageContent className="text-[0.9rem] leading-relaxed group-[.is-user]:rounded-2xl group-[.is-user]:px-4 group-[.is-user]:py-2.5">
            {message.role === "user" ? (
              <LongText markdown={fromEmplio || MARKDOWN.test(text)}>
                {/* Emplio's briefs, and anything typed with markdown (bold, lists, headings, code), show formatted;
                    plain messages keep their @mention and /command highlights */}
                {fromEmplio || MARKDOWN.test(text) ? (
                  <MessageResponse className="leading-relaxed [&_li]:my-1">{userFacingText(fromEmplio ? text.slice(FROM_EMPLIO.length) : text)}</MessageResponse>
                ) : (
                  <QuotedText text={userFacingText(text)} marks={sentMarks(message)} links={sentLinks(message)} />
                )}
              </LongText>
            ) : isLast && busy && message.parts.every((p) => p.type !== "text" && !isStep(p.type) && !(p.type === "reasoning" && p.text.trim())) ? (
              thinking(message)
            ) : (
              <>
                {/* a note nobody asked for (a brief, a check-in, an automation's result): its first lines, Show more for the rest */}
                <Folded when={message.parts.some((p) => p.type === "data-from" || p.type === "data-automation")}>
                  <ReplyContext value={messages[i + 1]?.role === "user" && !isHidden(messages[i + 1]!) ? userFacingText(textOf(messages[i + 1]!)) : undefined}>
                    <AssistantParts
                      message={message}
                      streaming={isLast && status === "streaming"}
                      renderText={(t, streaming) => (
                        // a draft in an earlier reply was already answered: only Copy stays (quote-draft.tsx)
                        <DraftQuoteContext value={isLast ? draftActions : { ...draftActions, done: true }}>
                          <AssistantReply text={t.replace("[SILENT]", "").trim()} streaming={streaming} onSend={(t) => handlers.current.send(t)} />
                        </DraftQuoteContext>
                      )}
                    />
                  </ReplyContext>
                </Folded>
                {/* a note Emplio posted on its own: where it worked it out, and (automations) a way to quieten it */}
                {(fromOf(message) || automationOf(message)) && (
                  <div className="flex items-center gap-3 text-xs">
                    {fromOf(message) && (
                      <Link href={`/chat/${fromOf(message)}`} className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
                        See how I got there
                      </Link>
                    )}
                    {automationOf(message) && <StopTelling name={automationOf(message)!} />}
                  </div>
                )}
                {isLast && busy && thinking(message)}
              </>
            )}
          </MessageContent>
        )}
        {message.role === "user" && editing !== message.id && (
          <UserMessageActions
            text={userFacingText(text)}
            versions={(message.metadata as Versions | undefined)?.versions ?? []}
            current={message.id}
            // a Telegram thread is answered there, so it isn't edited here either
            disabled={busy || onTelegram}
            onEdit={
              text && !fromEmplio
                ? () => {
                    setEditText(userFacingText(text));
                    setEditing(message.id);
                    // stay on the message being edited, not the end of the chat
                    stuck.current = false;
                    requestAnimationFrame(() => document.querySelector("[data-editing]")?.scrollIntoView({ block: "nearest" }));
                  }
                : undefined
            }
            onShow={(v) => void handlers.current.showVersion(v)}
          />
        )}
        {message.role === "assistant" && !(isLast && busy) && text && (
          <MessageActions className="-ml-1.5 gap-0.5 text-muted-foreground [&_button]:size-7 [&_svg]:size-3.5! opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100">
            <CopyButton text={text} />
            <ReportButton messageId={message.id} />
          </MessageActions>
        )}
      </Message>
      </Fragment>
    );
  };

  const liveTitle = conversations?.find((c) => c.id === id)?.title ?? title;
  // an old Telegram-only thread is answered there; the main chat is on Telegram and here at once
  const here = conversations?.find((c) => c.id === id);
  const onTelegram = here?.channel === "telegram" && here.kind !== "main";
  const firstName = me?.user.name?.split(" ")[0];

  // for the memoized message list below: its buttons call the latest of these, without redrawing it
  const handlers = useRef({ send, sendText, dispatch, saveEdit, showVersion, callStarted: becameReal });
  handlers.current = { send, sendText, dispatch, saveEdit, showVersion, callStarted: becameReal };
  // the same function every render, so the cards that send (connect, ask) aren't drawn again on each key
  const sendLatest = useCallback((text: string) => handlers.current.sendText(text), []);

  // drawn messages, kept while nothing they show changed: while a reply streams only it is drawn again
  const rows = useRef(new WeakMap<UIMessage, { sig: string; node: React.ReactNode }>());
  const row = (m: UIMessage, i: number) => {
    const isLast = i === messages.length - 1;
    // busy only matters to the last message and the prompts' edit buttons: a send doesn't redraw every old reply
    const sig = [i, messages[i - 1]?.id, isLast && status, (isLast || m.role === "user") && busy, editing === m.id && editText, i === lastUserIdx, onTelegram, isLast && summarizing, messages[i + 1]?.id].join("|");
    const kept = rows.current.get(m);
    if (kept?.sig === sig) return kept.node;
    const node = renderMessage(m, i);
    rows.current.set(m, { sig, node });
    return node;
  };

  // Typing re-rendered every message and its buttons (~200ms a key on a long chat): the list is only drawn
  // again when something it shows changes. Its buttons reach for the latest handlers through `handlers`.
  const list = useMemo(
    () =>
      turns.slice(-shown).map((turn, t, visible) => {
        const latest = t === visible.length - 1;
        return (
          <div
            key={turn.key}
            // not content-visibility: heights guessed until scrolled near move the text on iPhones, which don't
            // keep the place when something above changes size (TURNS_SHOWN keeps what's drawn small)
            className="flex flex-col gap-6"
            // less the room kept for the bar's card, so the sent message's place is the very end and the reply is followed as it grows
            style={latest && pinLatest ? { minHeight: `calc(var(--chat-h, 0px) - ${PIN_GAP + LIST_PADDING + cardRoom}px)` } : undefined}
          >
            {turn.items.map((m, n) => row(m, turn.start + n))}
            {latest && (
              <>
                {busy && messages.at(-1)?.role === "user" && (
                  <Message from="assistant">
                    <MessageContent className="text-[0.9rem] leading-relaxed">{thinking()}</MessageContent>
                  </Message>
                )}

                {messages.length > 0 && <SavedNotes chatId={id} busy={busy} />}

                {error && !reconnecting && (
                  <div className="flex items-center gap-3 rounded-xl border border-destructive/20 bg-destructive/5 px-4 py-3 text-sm">
                    <TriangleAlertIcon className="size-4 shrink-0 text-destructive" />
                    <span className="flex-1">{paused ? pausedNote(error.message) : replyFailed(error.message)}</span>
                    {/* what it did before failing is saved: carry on from there instead of redoing it */}
                    {paused && !!me && me.workspaces[0]?.role !== "member" && <SeePlans size="sm" />}
                    {!paused && messages.at(-1)?.role === "assistant" && (
                      <Button size="sm" variant="outline" onClick={() => handlers.current.dispatch({ text: "Continue", files: [] })}>
                        Continue
                      </Button>
                    )}
                    {!paused && (
                      <Button size="sm" variant={messages.at(-1)?.role === "assistant" ? "ghost" : "outline"} onClick={() => regenerate()}>
                        Try again
                      </Button>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        );
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- everything else it reads follows from these
    [id, messages, status, error, reconnecting, paused, editing, editText, summarizing, onTelegram, pinLatest, shown],
  );

  const messageBox = (
    <Composer
      c={composer}
      onSend={send}
      tip="chat"
      busy={busy}
      status={status}
      onStop={stopAll}
      roomy={empty}
      // not on phones: the keyboard would cover half the chat the moment it opens
      autoFocus={typeof window !== "undefined" && matchMedia("(pointer: fine)").matches}
      placeholder={quotes.length > 1 ? "Anything else? (optional)" : busy ? "Queue a follow-up…" : work?.status === "review" ? "Or say what to change" : (job ? `Message ${job.agent ?? "Emplio"}…` : from?.open && empty ? `Ask Emplio about ${from.open.title}…` : "Ask Emplio anything…")}
      above={
        <>
          {stopDialog}
          {stopJobDialog}
          {/* what's still going, however far up it was asked: each opens its chat */}
          {busyJobs.length > 0 && (
            <div className="mb-2 flex flex-col gap-1">
              {busyJobs.map((w) => (
                <Fragment key={w.id}>
                  <div className="flex min-w-0 items-center rounded-lg border bg-card text-xs text-muted-foreground">
                    <Link href={`/chat/${w.chatId}`} title={w.name} className="flex min-w-0 flex-1 items-center gap-2 px-3 py-1.5 hover:text-foreground">
                      {w.status === "working" ? <Spinner className="size-3.5" /> : <CircleHelpIcon className="size-3.5 shrink-0" />}
                      <span className="shrink-0 font-medium text-foreground">{w.agent}</span>
                      {w.status === "working" ? (
                        <Shimmer as="span" className="min-w-0 flex-1 truncate">{`· ${w.name}`}</Shimmer>
                      ) : (
                        <span className="min-w-0 flex-1 truncate">· waiting for your answer</span>
                      )}
                    </Link>
                    {/* a question they won't answer: stop it waiting, and the line goes. Still working: stop it (the
                        work it started stops too), Dec 14: there was no way to stop one from here */}
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={w.status === "asking" ? `Stop ${w.agent} waiting` : `Stop ${w.agent}`}
                      title={w.status === "asking" ? "Stop waiting" : "Stop"}
                      onClick={() =>
                        confirmStop({
                          title: w.status === "asking" ? `Stop ${w.agent} waiting?` : `Stop ${w.agent}?`,
                          description: w.status === "asking" ? "It stops waiting for your answer and won't carry on." : "It stops now, along with anything it started. Work it already finished stays.",
                          action: "Stop",
                          onConfirm: () =>
                            void api(`/jobs/${w.id}/${w.status === "asking" ? "close" : "stop"}`, {}).then(() => {
                              void queryClient.invalidateQueries({ queryKey: ["working", id] });
                              void queryClient.invalidateQueries({ queryKey: ["jobs"] });
                            }),
                        })
                      }
                      className="mr-1"
                    >
                      {w.status === "asking" ? <XIcon className="size-3.5" /> : <SquareIcon className="size-3 fill-current" />}
                    </Button>
                  </div>
                </Fragment>
              ))}
            </div>
          )}
        </>
      }
    />
  );

  return (
    <BrowserProvider value={browser}>
    <OpenFileProvider value={showFile}>
    <ChatSendContext value={sendLatest}>
    <ApprovalsContext value={kept}>
      <div className="flex min-h-0 flex-1">
        <div className="relative flex h-full min-w-0 flex-1 flex-col" {...dropZone}>
          {dragging && (
            <DropOverlay className="absolute" />
          )}
          <header className="flex h-14 shrink-0 items-center gap-2 border-b px-3">
            <SidebarTrigger className="max-md:hidden" />
            {!job?.from && (
              <Button variant="ghost" size="icon" className="size-10 shrink-0 text-muted-foreground md:size-8" aria-label="Back" onClick={() => router.push(lastPage())}>
                <ArrowLeftIcon />
              </Button>
            )}
            {job ? (
              // an agent's chat: the agent's name in full, then the job's title in grey taking whatever room is left (it
              // used to squeeze the name to "Reddit …"), and under them the chat that started it, one tap back
              <>
                {job.from && (
                  <Link
                    href={`/chat/${job.from.id}`}
                    aria-label={`Back to ${job.from.title}`}
                    className={buttonVariants({ variant: "ghost", size: "icon", className: "size-8 shrink-0 text-muted-foreground" })}
                  >
                    <ArrowLeftIcon />
                  </Link>
                )}
                <div className="flex min-w-0 flex-col justify-center px-1 leading-tight" title={job.name}>
                  <h1 className="flex min-w-0 items-baseline gap-1.5 font-sans text-sm font-medium tracking-normal">
                    <span className="max-w-[70%] shrink-0 truncate">{job.agent ?? job.name}</span>
                    {job.agent && <span className="min-w-0 truncate font-normal text-muted-foreground">· {job.name}</span>}
                  </h1>
                  {job.from && (
                    <Link href={`/chat/${job.from.id}`} className="truncate text-xs text-muted-foreground hover:text-foreground hover:underline">
                      Started from {job.from.title}
                    </Link>
                  )}
                </div>
              </>
            ) : work && !work.assigneeId ? (
              // one of Emplio's jobs: what, for whom, and how it's going
              <div className="flex min-w-0 flex-col justify-center px-1 leading-tight">
                <h1 className="truncate font-sans text-sm font-medium tracking-normal" title={work.title}>
                  {work.title}
                  {work.clientName && <span className="font-normal text-muted-foreground"> · {work.clientName}</span>}
                </h1>
                <p className={cn("truncate text-xs", stateOf(work).state === "needs" ? "text-warning" : "text-muted-foreground")}>{stateOf(work).label}</p>
              </div>
            ) : empty || !liveTitle ? (
              <h1 className="truncate px-2 font-sans text-sm font-medium tracking-normal max-md:px-1">{task ? "Task" : "New chat"}</h1>
            ) : (
              <EditableTitle id={id} title={liveTitle} />
            )}
            <div className="ml-auto flex items-center gap-2">
              <WhereWorking busy={busy} />
              {onTelegram && (
                <Badge
                  variant="outline"
                  className="text-muted-foreground"
                  title="This chat is on Telegram; reply there"
                >
                  <SendIcon className="text-[#229ED9]" />
                  Telegram
                </Badge>
              )}
              <BrowserChip />
              {work && canStop(work) && (
                <Button variant="outline" size="sm" className="max-md:h-10" onClick={() => stopTask(work)}>
                  <SquareIcon className="size-3 fill-current" />
                  Stop
                </Button>
              )}
            </div>
          </header>

          {empty ? (
            <div className="flex flex-1 flex-col items-center overflow-y-auto px-4 py-6 sm:pb-[10vh]">
              {/* my-auto, not justify-center: centred when it fits, scrolls from the top when it doesn't */}
              <div className="my-auto w-full max-w-2xl">
                <h2 className="mb-1.5 text-center text-2xl font-semibold sm:mb-2 sm:text-4xl">
                  {task ? task.title : greeting(firstName)}
                </h2>
                {task ? (
                  <div className="mb-5 flex flex-col items-center gap-3 sm:mb-8">
                    <p className="text-center text-sm text-muted-foreground sm:text-base">
                      {task.assigneeId
                        ? `For ${task.assigneeName}. Ask Emplio anything about it here.`
                        : task.dueAt && task.status === "todo"
                          ? `Emplio starts on this when it's due, ${new Date(task.dueAt).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}.`
                          : task.status === "todo" && !task.job
                            ? "Emplio starts on this soon."
                            : "Emplio is starting…"}
                    </p>
                    {!task.assigneeId && task.status === "todo" && !task.running && (
                      <Button size="sm" disabled={startTask.isPending || startTask.isSuccess} onClick={() => startTask.mutate(task.id)}>
                        {startTask.isSuccess ? "Starting…" : "Start now"}
                      </Button>
                    )}
                  </div>
                ) : (
                  <p className="mb-5 text-center text-sm text-muted-foreground sm:mb-8 sm:text-base">What can I take off your plate today?</p>
                )}
                {messageBox}
                {/* folds away once typing starts (kept mounted so the picked category survives); grid rows 1fr→0fr
                    animates the height without measuring it, and the heading and box above glide with it */}
                {!task && <div
                  inert={!!job || !!input.trim()}
                  className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none ${job || input.trim() ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr] opacity-100"}`}
                >
                  {/* -mx-4 px-4: the phone's sideways chip row still runs to the screen edge inside the clip */}
                  <div className="-mx-4 min-h-0 overflow-hidden px-4 sm:mx-0 sm:px-0">
                    <div className="mt-5 flex flex-wrap justify-center gap-2">
                      {(from?.open ? [`What's pending for ${from.open.title}?`, `What do you know about ${from.open.title}?`] : ["What needs me today?", "What are you working on?", "What can you do for me?"]).map((ask) => (
                        <Button key={ask} variant="outline" className="h-auto min-h-10 rounded-full px-4 whitespace-normal" onClick={() => send(ask)}>
                          {ask}
                        </Button>
                      ))}
                    </div>
                    <RecentOnPhone />
                  </div>
                </div>}
              </div>
            </div>
          ) : (
            <>
              <div className="relative flex min-h-0 flex-1 flex-col">
                <div
                  ref={scrollRef}
                  onScroll={() => {
                    lastScroll.current = Date.now();
                    checkBottom();
                  }}
                  // their own scrolling ends the hold on a just-sent prompt
                  onWheel={() => (pinnedAt.current = 0)}
                  onTouchStart={() => (pinnedAt.current = 0)}
                  // dragging the chat closes the keyboard, like a messaging app: the app hides iOS's Done bar (#282)
                  onTouchMove={() => {
                    const el = document.activeElement as HTMLElement | null;
                    if (el?.tagName === "TEXTAREA" || el?.tagName === "INPUT") el.blur();
                  }}
                  role="log"
                  // never sideways: a wide code block scrolls inside itself, the chat stays put (on a phone it felt like a web page)
                  className="relative flex-1 overflow-x-hidden overflow-y-auto overscroll-x-none"
                >
                  <QuoteButton
                    area={scrollRef}
                    onQuote={(text, file) => {
                      const next = addQuote(quotes, text);
                      // the second quote: what was typed answered the first, so it moves into the first's own box
                      // drawn now, not on the next frame: a phone only brings up its keyboard for a field focused during the tap
                      flushSync(() => {
                        // a file covers the chat on a phone: back to the chat, to write the answer
                        if (file && !matchMedia("(min-width: 1024px)").matches) setOpenFile(null);
                        if (quotes.length === 1 && next.length === 2 && input.trim()) {
                          next[0] = { ...next[0]!, note: input };
                          setInput("");
                        }
                        setQuotes(next);
                      });
                      // into its own answer box from two on, else the message box, with the caret at the end of what's typed
                      const box =
                        next.length > 1
                          ? document.querySelector<HTMLTextAreaElement>(`textarea[data-quote-note="${next.findIndex((q) => q.text === text)}"]`)
                          : document.querySelector<HTMLTextAreaElement>('textarea[name="message"]');
                      box?.focus();
                      box?.setSelectionRange(box.value.length, box.value.length);
                    }}
                  />
                  <div ref={contentRef} className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-8" style={cardRoom ? { paddingBottom: cardRoom + 32 } : undefined}>
                    <DraftQuoteContext value={draftActions}>
<InBarContext value={inBar}>{list}</InBarContext>
</DraftQuoteContext>
                    {narrow && browser.url && !browser.open && !browser.url.includes("/device-live/") && (
                      <BrowserStrip key={browser.chat} chat={browser.chat} name={agentBrowsers.find((b) => b.chatId === shownTab)?.name} resting={shownTab ? !busyJobs.some((w) => w.chatId === shownTab) : !busy} onOpen={browser.show} />
                    )}
                  </div>
                </div>
                {!atBottom && (
                  <Button
                    size="icon"
                    variant="secondary"
                    aria-label="Scroll to bottom"
                    onClick={() => scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" })}
                    style={cardRoom ? { bottom: cardRoom + 16 } : undefined}
                    className="absolute bottom-4 left-1/2 z-10 -translate-x-1/2 rounded-full border shadow-lg"
                  >
                    <ArrowDownIcon className="size-4" />
                  </Button>
                )}
              </div>
              {/* at the chat column's foot, as every page has its box (composer.tsx): a side panel keeps its full height */}
              <div className={ASK_FOOT}>
              <div className="pointer-events-auto relative mx-auto w-full max-w-3xl px-4">
                {queue.length > 0 && (
                  <QueuePanel
                    queue={queue}
                    paused={status === "error" && !reconnecting}
                    onEdit={editQueued}
                    onRemove={(item) => {
                      unsteer(item);
                      setQueue((q) => q.filter((x) => x.id !== item.id));
                    }}
                    onSendNow={busy ? sendNow : undefined}
                  />
                )}
                {/* what's waiting on them, one at a time, at the thumb: the buttons never move as the chat scrolls */}
                <AnswerBar
                  items={callUp ? [] : onTelegram ? barItems.filter((x) => x.kind === "approval") : barItems}
                  send={sendLatest}
                  onNext={answerNextStep}
                  onCloseNext={closeNextStep}
                  onRoom={(px) => px && setCardRoom(px)}
                  className="absolute inset-x-4 bottom-full z-20 pb-2"
                />
                {onTelegram ? (
                  <TelegramOnly />
                ) : (
                  <>
                    {!job && !onCall() && !barItems.length && <Offers messages={messages} />}
                    {work?.status === "review" && !busy && !work.replying && (
                      <Button className="mb-2 h-11 rounded-2xl px-5 text-base font-semibold" disabled={accept.isPending} onClick={() => accept.mutate(work)}>
                        Looks good
                      </Button>
                    )}
                    {work?.job && work.status === "done" && !busy && <DoAgain task={work} />}
                    {work?.status === "cancelled" && !busy && !work.replying && (
                      <Button variant="outline" className="mb-2 h-10 rounded-full bg-card" disabled={again.isPending} onClick={() => again.mutate(work)}>
                        <RotateCcwIcon />
                        Start again
                      </Button>
                    )}
                    {messageBox}
                  </>
                )}
              </div>
              </div>
            </>
          )}
        </div>
        {!job && <WelcomeDialog settled={status === "ready" && messages.some((m) => m.role === "assistant")} />}
        <BrowserPanel tabs={agentBrowsers} active={shownTab} onPick={pickTab} />
        <FilePanel file={browser.open ? null : openFile} onClose={() => setOpenFile(null)} />
      </div>
    </ApprovalsContext>
    </ChatSendContext>
    </OpenFileProvider>
    </BrowserProvider>
  );
}

// What a job was started with, at the top of its chat: there from the first moment
const JobCard = ({ title, client, filled }: { title: string; client: string | null; filled: { label: string; value: string }[] }) => (
  <section className="flex flex-col gap-3 rounded-3xl border bg-card p-4">
    <div>
      <p className="font-medium">{title}</p>
      {client && <p className="text-sm text-muted-foreground">{client}</p>}
    </div>
    {filled.length > 0 && (
      <dl className="flex flex-col gap-2 text-sm">
        {filled.map((f) => (
          <div key={f.label}>
            <dt className="text-muted-foreground">{f.label}</dt>
            <dd className="line-clamp-3 break-words whitespace-pre-wrap">{f.value}</dd>
          </div>
        ))}
      </dl>
    )}
  </section>
);

function QueuePanel({
  queue,
  paused,
  onEdit,
  onRemove,
  onSendNow,
}: {
  queue: Queued[];
  paused: boolean;
  onEdit: (item: Queued) => void;
  onRemove: (item: Queued) => void;
  onSendNow?: (item: Queued) => void;
}) {
  return (
    <div className="mx-3 rounded-t-xl border border-b-0 bg-muted px-1.5 pt-1.5 pb-1 animate-in fade-in slide-in-from-bottom-1 duration-150">
      <div className="px-2 pt-0.5 pb-1 text-xs text-muted-foreground">
        {paused ? "Paused · press Continue or Try again to send these" : "Queued · sent after the current step"}
      </div>
      <ul>
        {queue.map((item) => (
          <li
            key={item.id}
            className="group/q flex items-center gap-2 rounded-lg px-2 py-1 text-sm hover:bg-background animate-in fade-in duration-150"
          >
            <CornerDownRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">
              {item.text || <span className="text-muted-foreground">No message</span>}
            </span>
            {item.files.length > 0 && (
              <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                <PaperclipIcon className="size-3" />
                {item.files.length}
              </span>
            )}
            <span className="flex shrink-0 gap-0.5 opacity-100 transition-opacity sm:opacity-0 sm:group-hover/q:opacity-100 sm:focus-within:opacity-100">
              <Button size="icon-xs" variant="ghost" aria-label="Edit queued message" onClick={() => onEdit(item)}>
                <PencilIcon />
              </Button>
              {onSendNow && (
                <Button size="icon-xs" variant="ghost" aria-label="Send now" title="Send now (stops the current reply)" onClick={() => onSendNow(item)}>
                  <ArrowUpIcon />
                </Button>
              )}
              <Button size="icon-xs" variant="ghost" aria-label="Remove queued message" onClick={() => onRemove(item)}>
                <XIcon />
              </Button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function EditableTitle({ id, title }: { id: string; title: string }) {
  const [editing, setEditing] = useState(false);
  const rename = useRenameConversation();
  // the title it opened with shows as is; one that changes after (the AI's title replacing the first message) writes itself in
  const [opened] = useState(title);

  if (editing)
    return (
      <RenameInput
        initial={title}
        className="h-8 w-full max-w-md rounded-md border bg-background px-2 text-sm font-medium"
        onDone={(next) => {
          setEditing(false);
          if (next && next !== title) rename.mutate({ id, title: next });
        }}
      />
    );

  return (
    <button
      type="button"
      onClick={() => setEditing(true)}
      title="Rename chat"
      className="group/title flex min-w-0 items-center gap-2 rounded-md px-2 py-1 text-sm font-medium hover:bg-muted"
    >
      <h1
        key={title}
        className={cn("truncate font-sans tracking-normal", title !== opened && "type-in")}
        style={{ "--type-len": title.length } as React.CSSProperties}
      >
        {title}
      </h1>
      <PencilIcon className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover/title:opacity-100 group-focus-visible/title:opacity-100 pointer-coarse:opacity-60" />
    </button>
  );
}

// A long sent message folds to its first lines; "Show more" opens it.
// enough markdown in a sent message to be worth formatting: **bold**, `code`, a list, a heading or a fenced block
const MARKDOWN = /\*\*\S|`[^`\n]+`|^\s*(?:[-*+]|\d+\.)\s+\S|^#{1,6}\s|^```/m;

// a note Emplio sent on its own folds to 4 lines; anything else is shown as it is
const Folded = ({ when, children }: { when: boolean; children: React.ReactNode }) =>
  when ? (
    <LongText markdown clamp="line-clamp-4">
      {children}
    </LongText>
  ) : (
    children
  );

// older notes carry the link in their text already
const fromOf = (m: UIMessage) =>
  m.parts.some((p) => p.type === "text" && p.text.includes("See how I got there"))
    ? undefined
    : // several tasks' notes sent as one: no single place to point at
      (m.parts.filter((p) => p.type === "data-from") as { data?: string }[]).reduce<string | undefined>((_, p, i, all) => (all.length === 1 ? p.data : undefined), undefined);
// the automation a note came from (backend channels post), for its "Stop telling me"
const automationOf = (m: UIMessage) => (m.parts.find((p) => p.type === "data-automation") as { data?: string } | undefined)?.data;

// Under an automation's note: its later runs go only in the evening report (automations.ts quiet); Undo turns them back on
function StopTelling({ name }: { name: string }) {
  const [quiet, setQuiet] = useState(false);
  const set = useMutation({
    mutationFn: (q: boolean) => api(`/automations/${encodeURIComponent(name)}/quiet`, { quiet: q }),
    onSuccess: (_, q) => setQuiet(q),
  });
  return (
    <Button variant="link" size="sm" disabled={set.isPending} onClick={() => set.mutate(!quiet)} className="h-auto self-start p-0 text-xs text-muted-foreground hover:text-foreground">
      {quiet ? "Off: only in the evening report. Undo" : "Stop telling me about this"}
    </Button>
  );
}

function LongText({ children, markdown, clamp = "line-clamp-8" }: { children: React.ReactNode; markdown?: boolean; clamp?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (el && !open) setLong(el.scrollHeight > el.clientHeight + 1);
  }, [children, open]);
  return (
    <>
      <div ref={ref} className={cn("[overflow-wrap:anywhere]", !markdown && "whitespace-pre-wrap", !open && clamp)}>
        {children}
      </div>
      {long && (
        <Button variant="link" size="sm" onClick={() => setOpen(!open)} className="mt-1 h-auto p-0 text-muted-foreground hover:text-foreground">
          {open ? "Show less" : "Show more"}
        </Button>
      )}
    </>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <MessageAction
      tooltip={copied ? "Copied" : "Copy"}
      onClick={async (e) => {
        // copy what the user sees (generated UI has no readable source text)
        // every text block of the reply: one with commands in between has several
        const blocks = [...(e.currentTarget.closest(".group")?.querySelectorAll<HTMLElement>("[data-reply]") ?? [])];
        await copyText(blocks.map((b) => b.innerText.trim()).filter(Boolean).join("\n\n") || text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }, () => {});
      }}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
    </MessageAction>
  );
}

// Under a sent message: edit it (forks the chat), and with several versions, "‹ 2 / 3 ›" to switch between them.
function UserMessageActions({
  text,
  versions,
  current,
  disabled,
  onEdit,
  onShow,
}: {
  text: string;
  versions: string[];
  current: string;
  disabled: boolean;
  onEdit?: () => void;
  onShow: (id: string) => void;
}) {
  const at = versions.indexOf(current);
  return (
    <MessageActions className="absolute top-full right-0 gap-0.5 text-muted-foreground pointer-coarse:static pointer-coarse:self-end has-[[data-versions]]:static has-[[data-versions]]:self-end [&_button]:size-7 [&_svg]:size-3.5! opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100 has-[[data-versions]]:opacity-100">
      {text && <CopyButton text={text} />}
      {onEdit && !disabled && (
        <MessageAction tooltip="Edit" onClick={onEdit}>
          {/* drawn heavier than the copy icon at the same size */}
          <PencilIcon className="size-3!" />
        </MessageAction>
      )}
      {versions.length > 1 && at >= 0 && (
        <span data-versions className="flex items-center text-xs tabular-nums">
          <MessageAction tooltip="Previous version" disabled={disabled || at === 0} onClick={() => onShow(versions[at - 1]!)}>
            <ChevronLeftIcon />
          </MessageAction>
          {at + 1} / {versions.length}
          <MessageAction tooltip="Next version" disabled={disabled || at === versions.length - 1} onClick={() => onShow(versions[at + 1]!)}>
            <ChevronRightIcon />
          </MessageAction>
        </span>
      )}
    </MessageActions>
  );
}

// A Telegram thread is read here, answered there: what's typed on the web wouldn't reach Telegram.
function TelegramOnly() {
  const { data } = useQuery({ queryKey: channelsQueryKey, queryFn: () => api<Channels>("/channels") });
  // the bot itself, without the one-time link code
  const bot = data?.telegram.url?.split("?")[0];
  return (
    <div className="flex items-center gap-3 rounded-xl border bg-card px-4 py-3 text-sm shadow-sm">
      <SendIcon className="size-4 shrink-0 text-[#229ED9]" />
      <span className="min-w-0 flex-1 text-muted-foreground">This chat lives in Telegram. Reply there.</span>
      {bot && (
        <Button size="sm" variant="outline" className="shrink-0" nativeButton={false} render={<a href={bot} target="_blank" rel="noreferrer" />}>
          Open Telegram
        </Button>
      )}
    </div>
  );
}

// "2:05 pm" today, "Yesterday, 2:05 pm", then "Mon 26 Oct, 2:05 pm"
function when(d: Date) {
  const t = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 0) return t;
  if (days === 1) return `Yesterday, ${t}`;
  return `${d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}, ${t}`;
}

