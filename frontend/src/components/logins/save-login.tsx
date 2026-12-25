"use client";

import { DEFAULT_LOGIN_FIELDS, isSecretField, loginSaved, type Login, type LoginInput, type SaveLoginCard } from "@emplio/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, EyeIcon, EyeOffIcon, KeyRoundIcon, LockKeyholeIcon } from "lucide-react";
import { type ReactNode, useContext, useState } from "react";
import { InBarContext } from "@/components/chat/ask-card";
import { ChatSendContext } from "@/components/chat/connect-card";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";

// Saved passwords and keys. They go straight to our server, which keeps them encrypted; the AI employee
// only knows their names and the server fills them in for it (backend logins.ts).

export const loginsQueryKey = ["logins"];
export const useLogins = () => useQuery({ queryKey: loginsQueryKey, queryFn: () => api<Login[]>("/logins") });

// card: what the AI asked for (name and site fixed); without one, the person names it. client: saved from their page,
// named after them and the site
export function SaveLoginDialog({ card, client, onClose, onSaved }: { card?: SaveLoginCard; client?: { slug: string; name: string }; onClose: () => void; onSaved?: (l: Login) => void }) {
  const queryClient = useQueryClient();
  const [kind, setKind] = useState(card?.kind ?? "login");
  const [name, setName] = useState(card?.name ?? "");
  const [site, setSite] = useState(card?.site ?? "");
  // a login asks for just the boxes that site's sign-in page has (the AI read them off it)
  const labels = card?.fields?.length ? card.fields : DEFAULT_LOGIN_FIELDS;
  const [fields, setFields] = useState<Record<string, string>>({});
  const [value, setValue] = useState("");
  const save = useMutation({
    mutationFn: () => api<Login>("/logins", (kind === "login" ? { name: client ? `${client.name} ${site}` : name, kind, site, fields, client: (client ?? card?.client)?.slug } : { name, kind, site, value }) satisfies LoginInput),
    onSuccess: (l) => {
      void queryClient.invalidateQueries({ queryKey: loginsQueryKey });
      onSaved?.(l);
      onClose();
    },
  });
  const key = kind === "key";
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <div className="flex items-center gap-3">
            <div className="flex size-9 items-center justify-center rounded-lg border bg-muted">
              {key ? <KeyRoundIcon className="size-4" /> : <LockKeyholeIcon className="size-4" />}
            </div>
            <DialogTitle>{card ? `Save ${key ? "key" : "login"} for ${card.site}` : client ? `Sign-in for ${client.name}` : "Save a login or key"}</DialogTitle>
          </div>
          <DialogDescription>
            Stored encrypted. Emplio {key ? "uses it" : "signs in with it"} for you, only on {site || "that site"}, and never sees it.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          {!card && (
            <>
              {!client && (
              <Tabs value={kind} onValueChange={(k) => setKind(k as typeof kind)}>
                <TabsList className="w-full">
                  {(["login", "key"] as const).map((k) => (
                    <TabsTrigger key={k} value={k}>
                      {k === "login" ? "Website login" : "API key or token"}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
              )}
              <label className="grid gap-1.5 text-sm font-medium">
                Website
                <Input required placeholder={key ? "api.example.com" : "example.com"} value={site} onChange={(e) => setSite(e.target.value)} />
              </label>
              {!client && (
                <label className="grid gap-1.5 text-sm font-medium">
                  Name
                  <Input required placeholder={key ? "VERCEL_TOKEN" : "VERCEL"} value={name} onChange={(e) => setName(e.target.value)} />
                </label>
              )}
            </>
          )}
          {key ? (
            <label className="grid gap-1.5 text-sm font-medium">
              Key or token
              <Input type="password" autoComplete="new-password" autoFocus={!!card} required value={value} onChange={(e) => setValue(e.target.value)} />
            </label>
          ) : (
            labels.map((label, i) => (
              <label key={label} className="grid gap-1.5 text-sm font-medium">
                {label}
                <Input
                  type={isSecretField(label) ? "password" : /^e-?mail( address)?$/i.test(label) ? "email" : /^(phone|mobile)( number)?$/i.test(label) ? "tel" : "text"}
                  autoComplete={isSecretField(label) ? "new-password" : "off"}
                  autoFocus={!!card && i === 0}
                  required={!!card?.fields?.length}
                  value={fields[label] ?? ""}
                  onChange={(e) => setFields((f) => ({ ...f, [label]: e.target.value }))}
                />
              </label>
            ))
          )}
          {save.error && <p className="text-sm text-destructive">{save.error.message}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending || (key ? !value : !Object.values(fields).some(Boolean))}>
              {save.isPending && <Spinner className="size-3.5" />}
              Save
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// The boxes themselves, on the card that asks for them (answer-bar.tsx in a chat, need.tsx on Home)
export function SignInBoxes({ card, done }: { card: SaveLoginCard; done: () => void }) {
  const queryClient = useQueryClient();
  const key = card.kind === "key";
  const labels = key ? ["Key"] : card.fields?.length ? card.fields : DEFAULT_LOGIN_FIELDS;
  const [values, setValues] = useState(labels.map(() => ""));
  const [seen, setSeen] = useState(false);
  const save = useMutation({
    mutationFn: () => api<Login>("/logins", { name: card.name, kind: card.kind, site: card.site, client: card.client?.slug, ...(key ? { value: values[0] } : { fields: Object.fromEntries(labels.map((l, i) => [l, values[i]!])) }) } satisfies LoginInput),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: loginsQueryKey });
      done();
    },
  });
  return (
    <form
      className="flex shrink-0 flex-col gap-2.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!save.isPending && values.every((v) => v.trim())) save.mutate();
      }}
    >
      {labels.map((label, i) => {
        const secret = key || isSecretField(label);
        return (
          <span key={label} className="relative">
            <Input
              aria-label={label}
              placeholder={label}
              type={secret && !seen ? "password" : "text"}
              autoComplete={secret ? "new-password" : "off"}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              className={cn("h-12 bg-background px-3.5 text-lg md:text-lg", secret && "pr-14")}
              value={values[i]}
              onChange={(e) => setValues(values.with(i, e.target.value))}
            />
            {secret && (
              <Button type="button" variant="ghost" size="icon" className="absolute top-0.5 right-0.5 size-11" onClick={() => setSeen(!seen)} aria-label={seen ? "Hide it" : "Show it"}>
                {seen ? <EyeOffIcon className="size-5" /> : <EyeIcon className="size-5" />}
              </Button>
            )}
          </span>
        );
      })}
      {save.error && <p className="text-destructive">{save.error.message}</p>}
      <Button type="submit" className="h-13 w-full rounded-2xl text-lg font-semibold" disabled={!values.every((v) => v.trim())} data-main="">
        {save.isPending ? <Spinner className="size-6" /> : key ? "Save" : "Sign in"}
      </Button>
      <p className="text-center text-sm text-muted-foreground">Kept locked. Emplio never sees it.</p>
    </form>
  );
}
export const signInTitle = (c: SaveLoginCard) => (c.kind === "key" ? `Key for ${c.site}` : `Sign in to ${c.site}`);

// In the chat: nothing while the bar above the chat box asks for it (or it's saved: Emplio goes on), a button otherwise
export function SaveLoginCardView({ card }: { card: SaveLoginCard }) {
  const [open, setOpen] = useState(false);
  const { data } = useLogins();
  const send = useContext(ChatSendContext);
  const inBar = useContext(InBarContext);
  if (loginSaved(card, data ?? []))
    return (
      <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <CheckIcon className="size-4 text-primary" /> Signed in to {card.site}
      </p>
    );
  if (!data || inBar.has(loginKey(card))) return null;
  return (
    <>
      <Button variant="secondary" className="h-11 self-start px-4 text-base" onClick={() => setOpen(true)}>
        {card.kind === "key" ? <KeyRoundIcon className="size-5" /> : <LockKeyholeIcon className="size-5" />}
        {signInTitle(card)}
      </Button>
      {open && <SaveLoginDialog card={card} onClose={() => setOpen(false)} onSaved={() => send?.(savedWords(card))} />}
    </>
  );
}
export const loginKey = (c: SaveLoginCard) => `login-${c.name}-${c.askedAt ?? ""}`;
// what Emplio is told once it's in
export const savedWords = (c: SaveLoginCard) => `I've saved the ${c.kind === "key" ? "key" : "login"} for ${c.site}.`;
