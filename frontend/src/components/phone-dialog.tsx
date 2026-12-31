"use client";

// Someone signed in by email adds their mobile number: typed, then proven with a texted code. From then on they can
// sign in with either, and WhatsApp and Telegram know them by it. Opened from Settings, and once by itself for
// anyone with no number (someone added to a team by email is never asked while signing in).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { PhoneInput, phoneProblem, plain } from "@/components/phone-input";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { api, meQueryKey, useMe } from "@/lib/api";
import { countryOf, splitPhone } from "@/lib/countries";

// whether this server can text codes
export const usePhoneSignIn = () =>
  !!useQuery({ queryKey: ["auth-options"], queryFn: () => api<{ google: boolean; phone?: boolean }>("/auth/options"), staleTime: Infinity }).data?.phone;

export function PhoneDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">{open && <AddPhone done={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function AddPhone({ done }: { done: () => void }) {
  const queryClient = useQueryClient();
  const { data: me } = useMe();
  // one typed at sign-up but never confirmed is ready to confirm
  const typed = me?.user.phone && !me.user.phoneConfirmed ? splitPhone(me.user.phone) : null;
  const [country, setCountry] = useState(typed?.country ?? "IN");
  const [number, setNumber] = useState(typed?.number ?? "");
  const [checked, setChecked] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const phone = `+${countryOf(country).dial}${number}`;
  const finish = () => {
    toast.success("Your number is added");
    void queryClient.invalidateQueries({ queryKey: meQueryKey });
    void queryClient.invalidateQueries({ queryKey: ["channels"] });
    done();
  };
  const send = useMutation({ mutationFn: () => api<{ ok: true; confirmed?: boolean }>("/me/phone/start", { phone }), onSuccess: (r) => r.confirmed && finish() });
  const verify = useMutation({ mutationFn: (typed: string) => api("/me/phone/verify", { phone, code: typed }), onSuccess: finish, onError: () => setCode("") });
  const sent = send.isSuccess;
  const error = checked ?? plain(sent ? verify.error : send.error);
  return (
    <>
      <DialogHeader>
        <DialogTitle>{sent ? "Type the code" : "Add your phone number"}</DialogTitle>
        <DialogDescription>{sent ? `We texted a 6-digit code to ${phone}.` : "Then you can sign in with it too."}</DialogDescription>
      </DialogHeader>
      {sent ? (
        <InputOTP maxLength={6} value={code} onChange={setCode} onComplete={(typed: string) => !verify.isPending && verify.mutate(typed)} autoFocus autoComplete="one-time-code" aria-label="Code from the text">
          <InputOTPGroup>
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <InputOTPSlot key={i} index={i} className="size-11 text-base" />
            ))}
          </InputOTPGroup>
        </InputOTP>
      ) : (
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            const problem = phoneProblem(country, number);
            setChecked(problem);
            if (!problem) send.mutate();
          }}
        >
          <PhoneInput id="add-phone" country={country} setCountry={setCountry} value={number} setValue={(v) => (setNumber(v), setChecked(null))} autoFocus />
          <Button type="submit" size="lg" className="h-11" disabled={send.isPending}>
            {send.isPending ? "Sending…" : "Send code"}
          </Button>
        </form>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
      {sent && (
        <Button variant="ghost" size="sm" className="justify-self-start text-muted-foreground" onClick={() => (send.reset(), verify.reset(), setCode(""))}>
          Change number
        </Button>
      )}
    </>
  );
}

// Asked once on this device; closing it is a no, and Settings still has it
const ASKED = "emplio-phone-asked";
export function PhoneAsk() {
  const { data: me } = useMe();
  const on = usePhoneSignIn();
  const [asked, setAsked] = useState(() => {
    try {
      return !!localStorage.getItem(ASKED);
    } catch {
      return true;
    }
  });
  const close = () => {
    setAsked(true);
    try {
      localStorage.setItem(ASKED, "1");
    } catch {}
  };
  return <PhoneDialog open={on && !!me && me.user.phone === null && !asked} onOpenChange={(open) => !open && close()} />;
}
