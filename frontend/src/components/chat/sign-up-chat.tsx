"use client";

// Signed out, /chat is this: Emplio says hi (in the words of the page they came from), they pick or type a job, and
// signing in happens right here in the chat: number, code, and for a new account their name and business. Fixed
// steps, no AI: nothing to go off script, no cost per visitor. Once in, the real chat opens and sends the job
// (chat-view.tsx reads SAY_TEXT), set up as the welcome page would (welcome-page.tsx).
import { afterWelcome, FREE_CREDITS, track } from "@cloud/client";
import { kindOf, type AuthPhoneVerifyResponse, type AuthStartResponse, type InviteInfo, type MeResponse } from "@emplio/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpIcon, ArrowUpRightIcon, CheckIcon, PlayIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Message, MessageContent } from "@/components/ai-elements/message";
import { SAY_FILES, SAY_TEXT, upload } from "@/components/chat/attachments";
import { JUST_JOINED } from "@/components/chat/first-run";
import { toast } from "sonner";
import { Logo } from "@/components/logo";
import { PhoneInput, phoneProblem, plain } from "@/components/phone-input";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { Spinner } from "@/components/ui/spinner";
import { KIND_HINT } from "@/components/welcome/welcome-page";
import { api, API_URL, meQueryKey, useMe } from "@/lib/api";
import { countryOf } from "@/lib/countries";
import { emailTypo } from "@/lib/email-typo";
import { embeddedBrowser } from "@/lib/embedded-browser";
import { hideSplash } from "@/lib/splash";
import { cn } from "@/lib/utils";

// what the page they came from left (cloud landing.tsx): who it's for ("CA firms") and its starting jobs, [label, job, sample files it starts with]
export const SIGN_UP_START = "emplio-start";
type Start = { who?: string; starts: [label: string, job: string, files?: string[]][]; does?: string[]; page?: string; film?: string };
// the third option, the same on every page
const ANYONE: [string, string] = ["Find my pending work", "Show me all my pending work and tell me what you can do for me"];
const ANY: Start = {
  does: ["Chases clients for what they owe you", "Does the paperwork", "Follows up with your team"],
  starts: [
    ["Chase clients for missing documents", "Every Monday, check which clients still owe us documents for this month and draft a reminder to each one"],
    ["Draft weekly client updates", "Every Friday, write each client a short update on what we did this week and what's next, and send them to me to approve"],
  ],
};
const RESEND_SECONDS = 60;
// a Google sign-in that failed comes back with ?error=<code> (backend auth.ts)
const GOOGLE_ERRORS: Record<string, string> = {
  cancelled: "Google sign-in was cancelled.",
  failed: "Google sign-in didn't work. Try again.",
  "no-email": "Google didn't share a confirmed email address.",
  "invite-only": "This Emplio is invite-only. Ask its owner to add you to the team.",
  "phone-account": "This email is on an account made with a phone number. Sign in with that number.",
};
const EMAIL_HAS_ACCOUNT = /already has an Emplio account/;
const NUMBER_HAS_ACCOUNT = /That number already has an account/;

const read = <T,>(get: () => T, fallback: T) => {
  try {
    return get() ?? fallback;
  } catch {
    return fallback;
  }
};
const keep = (text: string) => void read(() => sessionStorage.setItem(SAY_TEXT, text), undefined);

// does: the greeting's short list of what it does, under its first line
// bold: a part of text shown in bold (the greeting's "AI employee for CA firms")
// more: a "Learn more" link back to the page they came from
type Turn = { from: "user" | "assistant"; text: string; bold?: string; does?: string[]; after?: string; more?: string };

// Emplio's lines come in one line at a time (was a word at a time, 60ms a word: too slow to wait through, Dec 14),
// quick enough not to keep a first-time visitor waiting, slow enough to follow. Only here, before signing in.
const LINE_MS = 250;
const fade = "animate-in fade-in slide-in-from-bottom-1 fill-mode-both duration-300 motion-reduce:animate-none";
function words(text: string, from: number) {
  return text.trim() ? <span className={fade} style={{ animationDelay: `${from}ms` }}>{text}</span> : text;
}
function boldWords(text: string, bold: string | undefined, from: number) {
  const at = bold ? text.indexOf(bold) : -1;
  if (at < 0) return words(text, from);
  return (
    <span className={fade} style={{ animationDelay: `${from}ms` }}>
      {text.slice(0, at)}
      <strong className="font-semibold">{bold}</strong>
      {text.slice(at + bold!.length)}
    </span>
  );
}
const count = (text: string) => (text.trim() ? LINE_MS : 0);
// when a turn has finished writing itself in
const writtenBy = (turn: Turn, wait: number) => wait + count(turn.text) + (turn.does ?? []).reduce((n, d) => n + count(d), 0) + count(turn.after ?? "");
// the 1-minute film above the greeting: only its still loads with the chat; the film streams once tapped, in place
// (as on the CA page, cloud landing.tsx CaFilm)
function Film({ src }: { src: string }) {
  const [on, setOn] = useState(false);
  return (
    <div className="relative aspect-video w-full shrink-0 animate-in overflow-hidden rounded-2xl border bg-muted fill-mode-both fade-in duration-500 motion-reduce:animate-none">
      {on ? (
        <video src={src} poster={src.replace(/\.mp4$/, "-poster.jpg")} controls autoPlay playsInline className="size-full" />
      ) : (
        <button type="button" onClick={() => (setOn(true), track("signup_chat_film", { film: src }))} className="group absolute inset-0 grid place-items-center" aria-label="Play the 1-minute video">
          {/* eslint-disable-next-line @next/next/no-img-element -- a plain still, sized by its box */}
          <img src={src.replace(/\.mp4$/, "-poster.jpg")} alt="" className="absolute inset-0 size-full object-cover" />
          <span className="absolute inset-0 bg-black/35 transition-colors group-hover:bg-black/25" />
          <span className="relative flex flex-col items-center gap-3 text-white">
            <span className="grid size-14 place-items-center rounded-full bg-primary shadow-lg ring-8 ring-white/20 transition-transform group-hover:scale-105 group-active:scale-95">
              <PlayIcon className="ml-1 size-6 fill-current" />
            </span>
            <span className="rounded-full bg-black/40 px-3 py-1 text-sm font-medium backdrop-blur">See Emplio work · 1 min</span>
          </span>
        </button>
      )}
    </div>
  );
}
function Written({ turn, wait }: { turn: Turn; wait: number }) {
  let at = wait + count(turn.text);
  const list = (turn.does ?? []).map((d) => {
    const start = at;
    at += count(d);
    return [d, start] as const;
  });
  return (
    <>
      <p className="whitespace-pre-line">{boldWords(turn.text, turn.bold, wait)}</p>
      {!!list.length && (
        <ul className="flex flex-col gap-1.5">
          {list.map(([d, start]) => (
            <li key={d} className="flex items-start gap-2">
              <CheckIcon className="mt-1 size-4 shrink-0 animate-in fade-in fill-mode-both text-primary duration-300 motion-reduce:animate-none" style={{ animationDelay: `${start}ms` }} />
              <span>{words(d, start)}</span>
            </li>
          ))}
        </ul>
      )}
      {turn.after && <p>{words(turn.after, at)}</p>}
      {turn.more && (
        <div
          className="flex animate-in flex-wrap items-center gap-x-4 gap-y-1 text-sm font-medium fill-mode-both fade-in duration-500 motion-reduce:animate-none"
          style={{ animationDelay: `${at + count(turn.after ?? "")}ms` }}
        >
          {turn.more && (
            <Link
              href={turn.more}
              onClick={() => track("signup_chat_learn_more", { page: turn.more })}
              className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline"
            >
              Learn more about Emplio
              <ArrowUpRightIcon className="size-3.5" />
            </Link>
          )}
        </div>
      )}
    </>
  );
}

export function SignUpChat() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: me } = useMe();
  const options = useQuery({ queryKey: ["auth-options"], queryFn: () => api<{ google: boolean; phone?: boolean }>("/auth/options"), staleTime: Infinity });
  const phoneOn = !!options.data?.phone;
  // what the link that brought them here says: a failed Google sign-in (?error), Google's name for a new person
  // (?name), a team invite's email (?invite), or just signed out (?signin)
  const [params] = useState(() => read(() => new URLSearchParams(location.search), new URLSearchParams()));
  const googleError = GOOGLE_ERRORS[params.get("error") ?? ""] ?? null;
  const inviteToken = params.get("invite");
  const invite = useQuery({
    queryKey: ["invite", inviteToken],
    queryFn: () => api<InviteInfo>(`/auth/invite?${new URLSearchParams({ token: inviteToken! })}`),
    enabled: !!inviteToken,
    retry: false,
    staleTime: Infinity,
  });
  const [start] = useState<Start>(() => read(() => {
    const s = JSON.parse(sessionStorage.getItem(SIGN_UP_START) ?? "null") as Start | null;
    return s?.starts?.length ? s : ANY;
  }, ANY));
  // a job typed on the page before coming here is already said
  const [job, setJob] = useState<{ label: string; text: string } | null>(() => read(() => {
    const t = sessionStorage.getItem(SAY_TEXT);
    return t ? { label: t, text: t } : null;
  }, null));
  // the job goes with them into the real chat, with its sample files if it has any (without them if that fails)
  const keepJob = async () => {
    if (!job) return;
    const samples = start.starts.find(([, text]) => text === job.text)?.[2] ?? [];
    const files = await Promise.all(
      samples.map(async (url) => {
        const got = await fetch(url);
        if (!got.ok) throw new Error(`${url}: ${got.status}`);
        const file = new File([await got.blob()], url.split("/").pop()!);
        return upload(file, got.headers.get("content-type") ?? "application/octet-stream", () => {}).done;
      }),
    ).catch(() => []);
    read(() => sessionStorage.setItem(SAY_FILES, JSON.stringify(files)), undefined);
    keep(job.text);
  };
  const [typed, setTyped] = useState("");
  // "Sign in" with no job: straight to the number
  const [signingIn, setSigningIn] = useState(() => params.has("signin") || params.has("error") || !!inviteToken);
  const [useEmail, setUseEmail] = useState(false);
  const byPhone = phoneOn && !useEmail;
  const [country, setCountry] = useState("IN");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [sentAt, setSentAt] = useState(0);
  const [now, setNow] = useState(0);
  // a new number, checked: the account is made with their name and email
  const [needsEmail, setNeedsEmail] = useState(false);
  // their email already has an account: its emailed code signs them in and adds the number
  const [joining, setJoining] = useState(false);
  const [name, setName] = useState(() => params.get("name") ?? "");
  const [business, setBusiness] = useState("");
  const [other, setOther] = useState("");
  const [checked, setChecked] = useState<string | null>(null);
  // named, and the owner of a new business: its id, for the last step (its name)
  const [ownerWs, setOwnerWs] = useState<string | null>(null);
  // signed in with Google or email, and the number they gave has an account: signing in with it (a texted code) instead
  const [takeover, setTakeover] = useState(false);

  const step = ownerWs ? "business" : takeover ? "code" : me || needsEmail ? "details" : codeSent ? "code" : job || signingIn ? "contact" : "hello";
  const askEmail = !me && needsEmail;
  // not when they just signed in with their number
  const askPhone = !!me && phoneOn && !(codeSent && byPhone);
  const dial = `+${countryOf(country).dial}`;
  const contact = byPhone ? `${dial} ${phone}` : email.trim();

  useEffect(() => void hideSplash(), []);
  // the invited email, ready if they pick email
  useEffect(() => void (invite.data && setEmail((e) => e || invite.data.email)), [invite.data]);
  useEffect(() => {
    if (step !== "code" || !sentAt) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [step, sentAt]);
  const wait = Math.max(0, RESEND_SECONDS - Math.floor((now - sentAt) / 1000));

  const refreshMe = () => queryClient.invalidateQueries({ queryKey: meQueryKey });

  const send = useMutation({
    mutationFn: (to?: string) =>
      byPhone && !to ? api<AuthStartResponse>("/auth/phone/start", { phone: dial + phone }) : api<AuthStartResponse>("/auth/start", { email: to ?? email.trim() }),
    onMutate: () => (setSentAt(Date.now()), setNow(Date.now())),
    onError: () => (setCodeSent(false), setCode(""), setSentAt(0)),
  });
  const verify = useMutation({
    mutationFn: (typedCode: string) =>
      byPhone
        ? api<AuthPhoneVerifyResponse>("/auth/phone/verify", { phone: dial + phone, code: typedCode, ...(inviteToken && { invite: inviteToken }) })
        : api<AuthPhoneVerifyResponse>("/auth/verify", { email: email.trim(), code: typedCode }),
    onError: () => setCode(""),
    // an account already: the app's layout swaps this for the real chat, which sends the job
    onSuccess: (r) => {
      if (r?.needsEmail) return setNeedsEmail(true);
      if (job) keep(job.text);
      track("signed_in", { via: "chat" });
      // a named account: back to work, greeted by name; a new email one still has its details to give
      void api<MeResponse>("/auth/me")
        .then(
          (m) =>
            m.user.name &&
            toast.success(invite.data ? `Welcome to ${invite.data.business}, ${m.user.name.split(" ")[0]}` : `Welcome back, ${m.user.name.split(" ")[0]}`, {
              description: job ? "Emplio is starting on your job." : undefined,
            }),
        )
        .catch(() => {})
        .finally(refreshMe);
    },
  });
  // their name and email (or number) make the account; a new business's owner then names it, the last step
  const where = () => (byPhone || askPhone ? countryOf(country).name : /Kolkata|Calcutta/.test(Intl.DateTimeFormat().resolvedOptions().timeZone) ? "India" : null);
  const welcome = async () => {
    track("signed_up", { via: "chat", phone: byPhone });
    toast.success(`Welcome to Emplio, ${name.trim().split(" ")[0]}!`, { description: job ? "Starting on your first job now." : "Let's set things up." });
    // the welcome dialog (and its confetti); not with a job, whose reply is the welcome: nothing goes over it
    if (!job) read(() => sessionStorage.setItem(JUST_JOINED, "1"), undefined);
    await refreshMe();
  };
  const saveName = useMutation({
    mutationFn: async () => {
      await api("/me/name", { name: name.trim(), ...(askEmail && { email: other.trim() }), ...(askPhone && { phone: dial + other }) });
      // should the app open before the last step, the job still goes
      if (job) keep(job.text);
      const w = (await api<MeResponse>("/auth/me").catch(() => null))?.workspaces[0];
      return w?.role === "owner" ? w.id : null;
    },
    // named on the same screen: straight in. Left empty, it's asked once more
    onSuccess: (id) => (!id ? void welcome() : business.trim() ? finish.mutate({ ws: id }) : setOwnerWs(id)),
    onError: (e) => {
      if (!EMAIL_HAS_ACCOUNT.test(e.message)) return;
      // sign in to that account with an emailed code, and the number joins it (backend /auth/verify)
      const to = other.trim();
      setUseEmail(true);
      setEmail(to);
      setNeedsEmail(false);
      setCode("");
      setJoining(true);
      setCodeSent(true);
      saveName.reset();
      send.mutate(to, { onError: () => setCodeSent(true) });
    },
  });
  // then what the welcome page does; none of it stops them getting in
  const finish = useMutation({
    mutationFn: async ({ ws, skip }: { ws: string; skip?: boolean }) => {
      await (async () => {
        const kind = kindOf(read(() => localStorage.getItem(KIND_HINT), null));
        const rename = skip ? "" : business.trim();
        if (rename || kind) await api(`/workspaces/${ws}`, { ...(rename && { name: rename }), ...(kind && { kind: kind.id }) }, "PATCH");
        await api("/setup/redo", {});
        const country = where();
        if (country && country !== "India") await api("/notes", { text: `The business is in ${country}.`, company: true });
        // the job they typed is done first, in a chat of its own; with none, they land on Home
        await keepJob();
        read(() => localStorage.removeItem(KIND_HINT), undefined);
        return afterWelcome(country ?? "Other", "/chat");
      })()
        .then((away) => away && router.replace(away))
        .catch(() => {});
      await welcome();
    },
  });

  // the chat so far, from where they are
  const turns: Turn[] = [
    {
      from: "assistant",
      ...(invite.data
        ? { text: `${invite.data.inviter ?? "Your team"} added you to ${invite.data.business} on Emplio.`, after: "Sign in to join them." }
        : invite.isError
          ? { text: "That invite link has run out, or was already used.", after: "Sign in to get to your team." }
          : {
              text: start.who ? `Hi, I'm Emplio, an AI employee for ${start.who}.` : "Hi, I'm Emplio, your AI employee.",
              bold: start.who ? `AI employee for ${start.who}` : "AI employee",
              // the page's three, then the same last one for every page
              does: [...(start.does?.slice(0, 3) ?? []), "Available 24/7 to help you work 10x faster"],
              after: "Give me a task you're working on today.",
              // no page (straight to /chat): the homepage, on Emplio's own site only (FREE_CREDITS: the cloud)
              more: start.page ?? (FREE_CREDITS ? "/" : undefined),
            }),
    },
  ];
  // the page's film, above the greeting (not for a team invite)
  const film = inviteToken ? undefined : (start.film ?? (FREE_CREDITS ? "/cloud/film.mp4" : undefined));
  const say = (from: Turn["from"], text: string) => turns.push({ from, text });
  if (job) say("user", job.label);
  if (step !== "hello" && !me) {
    const ask = byPhone ? "What's your mobile number?" : "What's your email?";
    say("assistant", job ? `Got it. I'll start as soon as you're in. ${ask}` : inviteToken ? ask : `Welcome back. ${ask}`);
  }
  if ((step === "code" || needsEmail) && !me) {
    say("user", contact);
    say(
      "assistant",
      joining
        ? "That email already has an account. I emailed it a code: type it to sign in, and your number is added."
        : byPhone
          ? "Sent you a 6-digit code."
          : send.data?.notEmailed
            ? "Email isn't set up on this server: the code is in its log."
            : "Emailed you a 6-digit code. Not there? Check Spam.",
    );
    // the code they typed, as their reply
    if (needsEmail && code) say("user", code);
  }
  if (step === "details" || step === "business")
    say("assistant", job ? "You're in. Tell me who you are, and I'll start." : "You're in. Tell me who you are.");
  if (takeover) {
    say("user", contact);
    say("assistant", "That number already has an account. I texted it a 6-digit code: type it to sign in there.");
  }
  if (step === "business") {
    say("user", name.trim());
    say("assistant", `Nice to meet you, ${name.trim().split(" ")[0]}. What's your business called?`);
  }

  const last = turns.at(-1);
  // the newest line in view, gliding
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [turns.length, step]);

  const pick = (label: string, text: string) => {
    // kept for the real chat only once they're in (verify, finish, Google): a refresh before that starts over
    track("signup_chat_job", { label: label.slice(0, 60), typed: label === text });
    // the number box isn't focused: no keyboard over Emplio's question on a phone
    setJob({ label, text });
  };
  // the number they typed has an account: a texted code signs them in there instead (backend /auth/phone/verify)
  const signInWithNumber = () => {
    track("signup_chat_number_taken");
    flushSync(() => {
      setUseEmail(false);
      setPhone(other);
      setCode("");
      setCodeSent(true);
      setTakeover(true);
      saveName.reset();
    });
    send.mutate(undefined, { onError: () => setTakeover(false) });
  };
  const signInNow = () => {
    track("signup_chat_sign_in");
    setSigningIn(true);
  };
  const back = () => {
    flushSync(() => {
      setTakeover(false);
      setJoining(false);
      setCodeSent(false);
      setCode("");
      setSentAt(0);
      verify.reset();
    });
    document.getElementById("contact")?.focus();
  };

  const typo = step === "contact" && !byPhone ? emailTypo(email) : step === "details" && askEmail ? emailTypo(other) : null;
  const current = { hello: null, contact: send, code: verify, details: saveName, business: finish }[step];
  const error = checked ?? plain(current?.error ?? (step === "code" ? send.error : null)) ?? (step === "contact" ? googleError : null);
  const google = options.data?.google && !embeddedBrowser();

  return (
    <main className="flex h-dvh flex-col bg-background pt-(--safe-top)">
      <header className="flex h-14 shrink-0 items-center justify-between border-b px-4">
        {/* back to the page they came from, like "Learn more" (the CA ad page's own logo then goes home) */}
        <Logo href={start.page ?? "/"} />
        {step === "hello" && (
          <Button variant="outline" className="h-9 rounded-full px-4 font-medium shadow-xs" onClick={signInNow}>
            Sign in
          </Button>
        )}
      </header>

      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col justify-end gap-6 px-4 py-8">
          {film && <Film src={film} />}
          {turns.map((t, i) => (
            <Message
              key={`${i}-${t.text}`}
              from={t.from}
              // Emplio answers a beat after them, as a person would
              className="animate-in fade-in slide-in-from-bottom-2 fill-mode-both duration-300 ease-out motion-reduce:animate-none"
              style={t.from === "assistant" && i > 0 ? { animationDelay: "250ms" } : undefined}
            >
              <MessageContent className="text-[0.9rem] leading-relaxed group-[.is-user]:rounded-2xl group-[.is-user]:px-4 group-[.is-user]:py-2.5">
                {t.from === "user" ? (
                  <p className="whitespace-pre-line">{t.text}</p>
                ) : (
                  <Written turn={t} wait={i > 0 ? 250 : 0} />
                )}
              </MessageContent>
            </Message>
          ))}
        </div>
      </div>

      <div className="shrink-0 px-4 pt-2 pb-[max(0.75rem,var(--safe-bottom))]">
        <div
          key={step + (useEmail ? "-email" : "")}
          className="mx-auto w-full max-w-3xl animate-in fade-in slide-in-from-bottom-3 fill-mode-both duration-300 ease-out motion-reduce:animate-none"
          // the answers come once Emplio's line is nearly written, as in a conversation
          style={{ animationDelay: `${last?.from === "assistant" ? Math.max(0, writtenBy(last, turns.length > 1 ? 250 : 0) - 300) : 0}ms` }}
        >
          {step === "hello" && (
            <div className="flex flex-col gap-3">
              <div className="overflow-hidden rounded-xl border bg-card">
                {[...start.starts.slice(0, 2), ANYONE].map(([label, text]) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => pick(label, text)}
                    className="flex w-full items-center gap-3 border-b px-4 py-3.5 text-left text-sm transition-colors last:border-b-0 hover:bg-muted active:bg-muted"
                  >
                    <span className="min-w-0 flex-1 font-medium">{label}</span>
                    <ArrowUpRightIcon className="size-4 shrink-0 text-muted-foreground" />
                  </button>
                ))}
              </div>
              <form
                className="flex items-center gap-2 rounded-3xl border bg-card py-1.5 pr-1.5 pl-5 shadow-sm transition-shadow focus-within:border-foreground/25 focus-within:shadow-md"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (typed.trim()) pick(typed.trim(), typed.trim());
                }}
              >
                <input
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  placeholder="Or give Emplio a job…"
                  aria-label="Give Emplio a job"
                  // not on phones: the keyboard would cover the two jobs
                  autoFocus={matchMedia("(pointer: fine)").matches}
                  className="h-10 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground md:text-[0.9rem]"
                />
                <Button type="submit" size="icon" className="size-9 rounded-full" disabled={!typed.trim()} aria-label="Send">
                  <ArrowUpIcon />
                </Button>
              </form>
            </div>
          )}

          {step !== "hello" && (
            <form
              className="flex flex-col gap-3 rounded-3xl border bg-card p-3 shadow-sm sm:p-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (step === "code") return verify.mutate(code);
                const problem = step === "contact" && byPhone ? phoneProblem(country, phone) : step === "details" && askPhone ? phoneProblem(country, other) : null;
                setChecked(problem);
                if (problem) return;
                if (step === "details") return saveName.mutate();
                if (step === "business") return finish.mutate({ ws: ownerWs! });
                // the code boxes open during the tap, so the keyboard stays up; a failed send goes back, with the error
                flushSync(() => setCodeSent(true));
                send.mutate(undefined);
              }}
            >
              {step === "contact" && (
                <>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    {byPhone ? (
                      <div className="min-w-0 flex-1">
                        <PhoneInput id="contact" country={country} setCountry={setCountry} value={phone} setValue={(v) => (setPhone(v), setChecked(null))} />
                      </div>
                    ) : (
                      <Input
                        id="contact"
                        className="h-12 text-base md:text-base"
                        type="email"
                        autoComplete="email"
                        autoCapitalize="none"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@company.com"
                        aria-label="Email"
                      />
                    )}
                    <Button type="submit" size="lg" className="h-12 shrink-0 px-5 text-base" disabled={send.isPending}>
                      Send code
                    </Button>
                  </div>
                  {google && (
                    <>
                      <div className="flex items-center gap-3 text-xs text-muted-foreground">
                        <span className="h-px flex-1 bg-border" />
                        or
                        <span className="h-px flex-1 bg-border" />
                      </div>
                      <a
                        className={cn(buttonVariants({ variant: "outline", size: "lg" }), "h-12 w-full border-foreground/15 text-base shadow-xs")}
                        href={`${API_URL}/auth/google?${new URLSearchParams({ next: "/chat" })}`}
                        onClick={() => (job && keep(job.text), track("signup_chat_google"))}
                      >
                        <svg viewBox="0 0 24 24" aria-hidden className="size-4">
                          <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.76h3.56c2.08-1.92 3.28-4.74 3.28-8.09z" />
                          <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.56-2.76c-.98.66-2.24 1.06-3.72 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z" />
                          <path fill="#FBBC05" d="M5.84 14.11a6.6 6.6 0 0 1 0-4.22V7.05H2.18a11 11 0 0 0 0 9.9l3.66-2.84z" />
                          <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1A11 11 0 0 0 2.18 7.05l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38z" />
                        </svg>
                        Continue with Google
                      </a>
                    </>
                  )}
                  {phoneOn && (
                    <Button type="button" variant="ghost" size="sm" className="self-center text-muted-foreground" onClick={() => {
                        flushSync(() => (setUseEmail(!useEmail), setChecked(null), send.reset()));
                        document.getElementById("contact")?.focus();
                      }}>
                      {byPhone ? "Use email instead" : "Use phone number instead"}
                    </Button>
                  )}
                </>
              )}

              {step === "code" && (
                <>
                  <InputOTP
                    id="code"
                    containerClassName="justify-center"
                    maxLength={6}
                    value={code}
                    onChange={setCode}
                    // in as soon as the sixth digit is typed or pasted
                    onComplete={(c: string) => !verify.isPending && verify.mutate(c)}
                    autoFocus
                    autoComplete={!byPhone && /Android/i.test(navigator.userAgent) ? "off" : "one-time-code"}
                    aria-label="6-digit code"
                  >
                    <InputOTPGroup>
                      {[0, 1, 2, 3, 4, 5].map((i) => (
                        <InputOTPSlot key={i} index={i} className="size-12 text-xl" />
                      ))}
                    </InputOTPGroup>
                  </InputOTP>
                  {verify.isPending && (
                    <p className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
                      <Spinner /> Checking…
                    </p>
                  )}
                  <div className="flex flex-wrap items-center justify-center gap-1 text-sm">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="text-muted-foreground"
                      disabled={wait > 0 || send.isPending}
                      onClick={() => (setCode(""), verify.reset(), send.mutate(joining ? email.trim() : undefined, { onError: () => setCodeSent(true) }))}
                    >
                      {wait > 0 ? `Send a new code in ${wait}s` : "Send a new code"}
                    </Button>
                    <span aria-hidden className="text-muted-foreground">·</span>
                    <Button type="button" variant="ghost" size="sm" className="text-muted-foreground" onClick={back}>
                      {byPhone ? "Change number" : "Change email"}
                    </Button>
                  </div>
                </>
              )}

              {step === "details" && (
                <>
                  <Input className="h-12 text-base md:text-base" aria-label="Your name" autoComplete="name" required autoFocus maxLength={100} value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" />
                  {askEmail && (
                    <Input className="h-12 text-base md:text-base" aria-label="Email" type="email" autoComplete="email" autoCapitalize="none" required maxLength={254} value={other} onChange={(e) => setOther(e.target.value)} placeholder="Email" />
                  )}
                  {askPhone && <PhoneInput id="other" country={country} setCountry={setCountry} value={other} setValue={(v) => (setOther(v), setChecked(null))} />}
                  {!inviteToken && <Input className="h-12 text-base md:text-base" aria-label="Business name" autoComplete="organization" maxLength={100} value={business} onChange={(e) => setBusiness(e.target.value)} placeholder="Business name" />}
                  <Button type="submit" size="lg" className="h-12 text-base" disabled={saveName.isPending || finish.isPending || !name.trim()}>
                    {(saveName.isPending || finish.isPending) && <Spinner />}
                    Start
                  </Button>
                  {askPhone && NUMBER_HAS_ACCOUNT.test(saveName.error?.message ?? "") && (
                    <Button type="button" variant="outline" size="lg" className="h-12 text-base" onClick={signInWithNumber}>
                      Sign in with this number
                    </Button>
                  )}
                </>
              )}

              {step === "business" && (
                <>
                  <Input className="h-12 text-base md:text-base" aria-label="Business name" autoComplete="organization" autoFocus maxLength={100} value={business} onChange={(e) => setBusiness(e.target.value)} placeholder="Business name" />
                  <Button type="submit" size="lg" className="h-12 text-base" disabled={finish.isPending || !business.trim()}>
                    {finish.isPending && <Spinner />}
                    {FREE_CREDITS ? "Start free" : job ? "Start" : "Meet Emplio"}
                  </Button>
                  <Button type="button" variant="ghost" size="sm" className="self-center text-muted-foreground" disabled={finish.isPending} onClick={() => finish.mutate({ ws: ownerWs!, skip: true })}>
                    Skip for now
                  </Button>
                </>
              )}

              {typo && (
                <button type="button" className="text-left text-sm text-muted-foreground" onClick={() => (step === "contact" ? setEmail(typo) : setOther(typo))}>
                  Did you mean <span className="font-medium text-foreground underline underline-offset-2">{typo}</span>?
                </button>
              )}
              {error && <p className={cn("text-sm text-destructive", step === "code" && "text-center")}>{error}</p>}
            </form>
          )}
        </div>
      </div>
    </main>
  );
}
