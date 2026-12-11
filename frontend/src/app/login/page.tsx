"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { Logo } from "@/components/logo";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ChevronDown } from "lucide-react";
import { COUNTRIES, countryOf } from "@/lib/countries";
import { Label } from "@/components/ui/label";
import type { AuthPhoneVerifyResponse, AuthStartResponse } from "@emplio/shared";
import { api, API_URL, meQueryKey, useMe } from "@/lib/api";
import { emailTypo } from "@/lib/email-typo";
import { JUST_JOINED } from "@/components/chat/first-run";
import { track } from "@cloud/client";
import { hideSplash } from "@/lib/splash";

const GOOGLE_ERRORS: Record<string, string> = {
  cancelled: "Google sign-in was cancelled.",
  failed: "Google sign-in didn't work. Try again.",
  "no-email": "Google didn't share a confirmed email address.",
  "invite-only": "This Emplio is invite-only. Ask its owner to add you to the team.",
};

// a new code can be asked for this long after the last (the server sends at most one a minute)
const RESEND_SECONDS = 60;

const nextOf = () => {
  const next = new URLSearchParams(location.search).get("next");
  // only a page of this app: no "//", "/\\" or tabs and spaces a browser would turn into another site
  return next && /^\/(?![/\\])[^\\\s]*$/.test(next) ? next : null;
};

// never "Bad Request" or "Failed to fetch": the server's own words when it has them, else plain ones
const plain = (error: Error | null) => {
  if (!error) return null;
  if (/fetch|network|load failed/i.test(error.message)) return "Can't reach Emplio. Check your internet and try again.";
  if (/^(bad request|unauthorized|forbidden|not found|internal server error|too many requests|something went wrong)$/i.test(error.message) || /^body\//.test(error.message))
    return "That didn't work. Check what you typed and try again.";
  return error.message;
};

// Indian numbers by default; the flag opens a searchable list of every country, the number goes on a number pad
function PhoneInput({ id, country, setCountry, value, setValue, autoFocus }: { id: string; country: string; setCountry: (iso: string) => void; value: string; setValue: (v: string) => void; autoFocus?: boolean }) {
  const [open, setOpen] = useState(false);
  const c = countryOf(country);
  return (
    <div className="flex h-12 w-full items-center rounded-lg border border-input transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          aria-label={`Country: ${c.name}, +${c.dial}`}
          className="flex h-full shrink-0 items-center gap-1.5 rounded-l-lg border-r border-input pr-2.5 pl-3 text-base outline-none hover:bg-muted/50 focus-visible:bg-muted/50"
        >
          <span className="text-xl leading-none">{c.flag}</span>
          <span className="tabular-nums">+{c.dial}</span>
          <ChevronDown className="size-4 text-muted-foreground" />
        </PopoverTrigger>
        <PopoverContent align="start" className="w-72 p-0">
          <Command>
            <CommandInput placeholder="Search country or code" />
            <CommandList className="max-h-72">
              <CommandEmpty>No country found.</CommandEmpty>
              <CommandGroup>
                {COUNTRIES.map((o) => (
                  <CommandItem
                    key={o.iso}
                    value={`${o.name} +${o.dial} ${o.iso}`}
                    onSelect={() => {
                      setCountry(o.iso);
                      setOpen(false);
                      // straight back to the number
                      requestAnimationFrame(() => document.getElementById(id)?.focus());
                    }}
                    className="gap-2.5 py-2"
                  >
                    <span className="text-lg leading-none">{o.flag}</span>
                    <span className="flex-1 truncate">{o.name}</span>
                    <span className="text-muted-foreground tabular-nums">+{o.dial}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      <input
        id={id}
        type="tel"
        inputMode="numeric"
        autoComplete="tel-national"
        required
        autoFocus={autoFocus}
        value={value}
        // pasted "+91 98765 43210" or "098765 43210": just the number
        onChange={(e) => {
          const max = country === "IN" ? 10 : 14;
          let d = e.target.value.replace(/\D/g, "");
          if (d.length > max && d.startsWith(c.dial)) d = d.slice(c.dial.length);
          setValue(d.replace(/^0+/, "").slice(0, max));
        }}
        placeholder={country === "IN" ? "98765 43210" : "Mobile number"}
        className="h-full min-w-0 flex-1 bg-transparent px-3 text-base tracking-wide outline-none placeholder:text-muted-foreground"
      />
    </div>
  );
}
// an Indian mobile number is 10 digits starting 6 to 9; elsewhere the server checks
const phoneProblem = (country: string, digits: string) =>
  country === "IN" && !/^[6-9]\d{9}$/.test(digits) ? "Enter your 10-digit mobile number." : digits.length < 6 ? "Enter your full mobile number." : null;

export default function LoginPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: me, isPending } = useMe();
  const options = useQuery({ queryKey: ["auth-options"], queryFn: () => api<{ google: boolean; phone?: boolean }>("/auth/options"), staleTime: Infinity });
  const phoneOn = !!options.data?.phone;
  // phone first where phone sign-in is on; email is one tap away
  const [useEmail, setUseEmail] = useState(false);
  const byPhone = phoneOn && !useEmail;
  const [email, setEmail] = useState("");
  const [country, setCountry] = useState("IN");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  // Google's name, when a Google sign-up still needs a phone number
  const [name, setName] = useState(() => (typeof location === "undefined" ? "" : (new URLSearchParams(location.search).get("name") ?? "")));
  // the other of the two, asked with the name: email after a phone sign-up, phone after an email or Google one
  const [other, setOther] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  // when the last code was asked for, for the "Send a new code" countdown
  const [sentAt, setSentAt] = useState(0);
  const [now, setNow] = useState(0);
  // a new number, checked: no account until they give their name and email
  const [needsEmail, setNeedsEmail] = useState(false);
  // that email's own code is on its way (a phone sign-up confirms its email too)
  const [emailCodeSent, setEmailCodeSent] = useState(false);
  // just named a new account (and made their first business): the welcome steps first
  const [joined, setJoined] = useState(() => typeof location !== "undefined" && new URLSearchParams(location.search).has("joined"));
  // a failed Google sign-in comes back with ?error=<code>
  const [googleError] = useState(() => (typeof location === "undefined" ? null : GOOGLE_ERRORS[new URLSearchParams(location.search).get("error") ?? ""] ?? null));

  // Logged in without a name, or a new number checked = new account that still needs onboarding.
  const step = me || needsEmail ? (emailCodeSent && !me ? "code" : "name") : codeSent ? "code" : "start";
  // the code screen for the email a phone sign-up gives
  const confirmingEmail = step === "code" && needsEmail;
  const askEmail = !me && needsEmail;
  const askPhone = !!me && phoneOn;
  const dial = `+${countryOf(country).dial}`;
  const fullPhone = dial + phone;
  // whose code the code screen is about: the phone or email signed in with, or a phone sign-up's email
  const codeByPhone = byPhone && !confirmingEmail;
  const shownContact = confirmingEmail ? other.trim() : byPhone ? `${dial} ${phone}` : email.trim();

  useEffect(() => {
    if (!me?.user.name) return;
    // cacheComponents keeps this page alive, hidden, after leaving it: start blank next time
    // (after logging out or deleting the account), not the old code step with its code filled in
    setEmail("");
    setPhone("");
    setCode("");
    setOther("");
    setCodeSent(false);
    setNeedsEmail(false);
    setEmailCodeSent(false);
    if (joined) {
      track("signed_up", { google: new URLSearchParams(location.search).has("joined") });
      try {
        sessionStorage.setItem(JUST_JOINED, "1");
      } catch {}
    }
    // a new business's owner picks its kind and name first (/welcome), then the chat, where the welcome dialog opens
    // and a job picked on the homepage starts; invited people go on as usual
    router.replace(joined && me.workspaces[0]?.role === "owner" ? "/welcome" : (nextOf() ?? "/home"));
  }, [me, router, joined]);

  // the countdown ticks only while it runs
  const wait = Math.max(0, RESEND_SECONDS - Math.floor((now - sentAt) / 1000));
  useEffect(() => {
    if (step !== "code" || !sentAt) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [step, sentAt]);

  const refreshMe = () => queryClient.invalidateQueries({ queryKey: meQueryKey });

  const start = useMutation({
    mutationFn: () => (confirmingEmail || (step === "name" && askEmail) ? api<AuthStartResponse>("/auth/start", { email: other.trim() }) : byPhone ? api<AuthStartResponse>("/auth/phone/start", { phone: fullPhone }) : api<AuthStartResponse>("/auth/start", { email: email.trim() })),
    onMutate: () => (setSentAt(Date.now()), setNow(Date.now())),
    onError: () => (setCodeSent(false), setCode(""), setSentAt(0)),
  });
  const verify = useMutation({
    mutationFn: (typed: string) =>
      confirmingEmail ? api<{ ok: true; joined: boolean }>("/me/name", { name, email: other.trim(), code: typed }) : byPhone ? api<AuthPhoneVerifyResponse>("/auth/phone/verify", { phone: fullPhone, code: typed }) : api<AuthPhoneVerifyResponse>("/auth/verify", { email: email.trim(), code: typed }),
    // a wrong code empties the boxes, still focused, for another go
    onError: () => setCode(""),
    onSuccess: (r: AuthPhoneVerifyResponse & { joined?: boolean }) => (r?.needsEmail ? setNeedsEmail(true) : (r?.joined && setJoined(true), refreshMe())),
  });
  const saveName = useMutation({
    mutationFn: () => api("/me/name", { name, ...(askPhone && { phone: dial + other }) }),
    onSuccess: () => (setJoined(true), refreshMe()),
  });

  const typo = step === "start" && !byPhone ? emailTypo(email) : step === "name" && askEmail ? emailTypo(other) : null;
  // a wrong number caught here, before a text is paid for
  const [checked, setChecked] = useState<string | null>(null);
  const current = { start, code: verify, name: saveName }[step];
  // a failed "Send a new code" shows on the code step too
  const error = checked ?? plain(current.error ?? (step === "code" || (step === "name" && askEmail) ? start.error : null)) ?? (step === "start" ? googleError : null);

  const showing = !isPending && !me?.user.name;
  useEffect(() => void (showing && hideSplash()), [showing]);

  if (!showing) return null;

  const differentContact = () => {
    setCodeSent(false);
    setCode("");
    setSentAt(0);
    verify.reset();
  };

  return (
    // centered on a phone too, clear of the status bar; "safe" centering falls back to the top when the keyboard
    // leaves too little room, so the logo never ends up under the clock; in the iPhone app, centered in what the
    // keyboard leaves (--keyboard: providers.tsx)
    <main className="flex flex-1 flex-col items-center justify-center-safe gap-8 px-6 py-24 max-sm:gap-6 max-sm:pt-[calc(var(--safe-top)+2.5rem)] max-sm:pb-10 mb-(--keyboard,0px) keyboard-glide">
      <Logo />
      <Card className="w-full max-w-sm shadow-xl shadow-primary/5">
        <CardHeader>
          <CardTitle className="font-heading text-2xl">{step === "name" ? "Welcome aboard" : "Sign up or log in"}</CardTitle>
          <CardDescription>
            {step === "start" && !byPhone && "Joining a team? Use the email they added you with."}
            {step === "code" && codeByPhone && `We texted a 6-digit code to ${shownContact}.`}
            {step === "code" && !codeByPhone && !start.data?.notEmailed && `We emailed a 6-digit code to ${shownContact}. It's in your email, not SMS. Not there? Check Spam.`}
            {step === "code" && !codeByPhone && start.data?.notEmailed && (
              <>
                Email isn't set up on this server, so the code is in its log. On the server, run{" "}
                <code className="rounded bg-muted px-1 py-0.5 text-xs">docker compose logs app | grep "sign-in code"</code>
              </>
            )}
            {step === "name" && "What should we call you?"}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {step === "start" && options.data?.google && (
            <>
              <a
                className={buttonVariants({ variant: "outline", size: "lg", className: "h-12 w-full text-base" })}
                href={`${API_URL}/auth/google?${new URLSearchParams({ next: nextOf() ?? "" })}`}
              >
                <svg viewBox="0 0 24 24" aria-hidden className="size-4">
                  <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.76h3.56c2.08-1.92 3.28-4.74 3.28-8.09z" />
                  <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.56-2.76c-.98.66-2.24 1.06-3.72 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z" />
                  <path fill="#FBBC05" d="M5.84 14.11a6.6 6.6 0 0 1 0-4.22V7.05H2.18a11 11 0 0 0 0 9.9l3.66-2.84z" />
                  <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1A11 11 0 0 0 2.18 7.05l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38z" />
                </svg>
                Continue with Google
              </a>
              <div className="my-4 flex items-center gap-3 text-xs text-muted-foreground">
                <span className="h-px flex-1 bg-border" />
                or
                <span className="h-px flex-1 bg-border" />
              </div>
            </>
          )}
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (step === "code") return verify.mutate(code);
              const problem = step === "start" && byPhone ? phoneProblem(country, phone) : step === "name" && askPhone ? phoneProblem(country, other) : null;
              setChecked(problem);
              if (problem) return;
              // the code box opens during the tap, not after the request: a phone only brings up its keyboard for
              // a field focused during a tap. If sending fails it goes back to the start, with the error.
              if (step === "start") flushSync(() => setCodeSent(true));
              // a phone sign-up's email: its code first, then the account
              if (step === "name" && askEmail) {
                flushSync(() => (setCode(""), verify.reset(), setEmailCodeSent(true)));
                return start.mutate(undefined, { onError: () => setEmailCodeSent(false) });
              }
              (step === "start" ? start : saveName).mutate();
            }}
          >
            {step === "start" && byPhone && (
              <div className="flex flex-col gap-2">
                <Label htmlFor="phone">Mobile number</Label>
                <PhoneInput id="phone" country={country} setCountry={setCountry} value={phone} setValue={(v) => (setPhone(v), setChecked(null))} autoFocus />
              </div>
            )}

            {step === "start" && !byPhone && (
              <div className="flex flex-col gap-2">
                <Label htmlFor="email">Email</Label>
                <Input className="h-12 text-base md:text-base"
                  id="email"
                  type="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  required
                  autoFocus
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@company.com"
                />
              </div>
            )}

            {step === "code" && (
              <div className="flex flex-col gap-2">
                <Label htmlFor="code">Verification code</Label>
                <InputOTP
                  id="code"
                  containerClassName="justify-center"
                  maxLength={6}
                  value={code}
                  onChange={setCode}
                  // signs in as soon as the sixth digit is typed or pasted
                  onComplete={(typed: string) => !verify.isPending && verify.mutate(typed)}
                  autoFocus
                  // Android keyboards offer the newest SMS code: right for a texted code, never ours for an emailed one
                  autoComplete={!codeByPhone && /Android/i.test(navigator.userAgent) ? "off" : "one-time-code"}
                >
                  <InputOTPGroup>
                    {[0, 1, 2, 3, 4, 5].map((i) => (
                      <InputOTPSlot key={i} index={i} className="size-12 text-xl" />
                    ))}
                  </InputOTPGroup>
                </InputOTP>
              </div>
            )}

            {step === "name" && (
              <div className="flex flex-col gap-2">
                <Label htmlFor="name">Full name</Label>
                <Input className="h-12 text-base md:text-base" id="name" autoComplete="name" required autoFocus maxLength={100} value={name} onChange={(e) => setName(e.target.value)} placeholder="Jane Doe" />
              </div>
            )}

            {step === "name" && askEmail && (
              <div className="flex flex-col gap-2">
                <Label htmlFor="other">Email</Label>
                <Input className="h-12 text-base md:text-base" id="other" type="email" autoComplete="email" autoCapitalize="none" required maxLength={254} value={other} onChange={(e) => setOther(e.target.value)} placeholder="you@company.com" />
              </div>
            )}

            {step === "name" && askPhone && (
              <div className="flex flex-col gap-2">
                <Label htmlFor="other">Mobile number</Label>
                <PhoneInput id="other" country={country} setCountry={setCountry} value={other} setValue={(v) => (setOther(v), setChecked(null))} />
              </div>
            )}

            {typo && (
              <button
                type="button"
                className="-mt-2 text-left text-sm text-muted-foreground"
                onClick={() => (step === "start" ? setEmail(typo) : setOther(typo))}
              >
                Did you mean <span className="font-medium text-foreground underline underline-offset-2">{typo}</span>?
              </button>
            )}

            {error && <p className="text-sm text-destructive">{error}</p>}

            <Button type="submit" size="lg" className="h-12 text-base" disabled={current.isPending || (step === "code" && code.length < 6)}>
              {step === "code" ? "Verify" : "Continue"}
            </Button>

            {step === "start" && phoneOn && (
              <Button type="button" variant="ghost" onClick={() => (setUseEmail(!useEmail), setChecked(null), start.reset())}>
                {byPhone ? "Use email instead" : "Use phone number instead"}
              </Button>
            )}

            {step === "code" && !codeByPhone && /@gmail\.com$/i.test(shownContact) && (
              <a className={buttonVariants({ variant: "outline", className: "w-full" })} href="https://mail.google.com/mail/u/0/#search/from%3Aemplio+in%3Aanywhere" target="_blank" rel="noreferrer">
                Open Gmail
              </a>
            )}

            {step === "code" && (
              <Button
                type="button"
                variant="outline"
                disabled={wait > 0 || start.isPending}
                onClick={() => {
                  setCode("");
                  verify.reset();
                  start.mutate(undefined, { onError: () => setCodeSent(true) });
                }}
              >
                {wait > 0 ? `Send a new code in ${wait}s` : "Send a new code"}
              </Button>
            )}

            {step === "code" && (
              <Button type="button" variant="ghost" onClick={confirmingEmail ? () => (setEmailCodeSent(false), setCode(""), verify.reset()) : differentContact}>
                {codeByPhone ? "Use a different number" : "Use a different email"}
              </Button>
            )}

            {step === "name" && askEmail && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setNeedsEmail(false);
                  setEmailCodeSent(false);
                  differentContact();
                  saveName.reset();
                }}
              >
                Use a different number
              </Button>
            )}
          </form>
        </CardContent>
      </Card>
    </main>
  );
}
