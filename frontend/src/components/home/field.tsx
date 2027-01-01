import type { JobInput } from "@emplio/shared";
import { CheckIcon } from "lucide-react";
import { VoiceInput } from "@/components/chat/voice-input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

const joined = (a: string, b: string) => [a.trim(), b].filter(Boolean).join(" ");

// "No sales in December": said by ticking it. Yes and No under it would read as two nos
export const isNone = (i: Pick<JobInput, "label" | "kind">) => i.kind === "yesno" && /^no\s/i.test(i.label);

// One thing to fill in, or one of a few answers to tap: before a job starts, and on Emplio's own questions
export function Field({ input, value, onChange }: { input: Pick<JobInput, "label" | "kind" | "options">; value: string; onChange: (v: string) => void }) {
  const box = "bg-card px-3.5 text-lg md:text-lg";
  const title = <span className="font-medium">{input.label}</span>;
  if (isNone(input))
    return (
      <label className="flex min-h-12 cursor-pointer items-center gap-3 text-lg font-medium">
        <Checkbox className="size-6" checked={value === "Yes"} onCheckedChange={(v) => onChange(v ? "Yes" : "")} />
        {input.label}
      </label>
    );
  if (input.kind === "choice" || input.kind === "several" || input.kind === "yesno") {
    const many = input.kind === "several";
    const options = input.kind === "yesno" ? ["Yes", "No"] : input.options;
    const on = many ? options.filter((o) => value.split("\n").includes(o)) : [value];
    const tap = (o: string) => onChange(many ? options.filter((x) => on.includes(x) !== (x === o)).join("\n") : on.includes(o) ? "" : o);
    return (
      <div role="group" aria-label={input.label} className="flex flex-col gap-1.5">
        <span>
          {title}
          {many && <span className="text-muted-foreground"> (pick any)</span>}
        </span>
        <div className="flex flex-wrap gap-2">
          {options.map((o) => (
            <Button key={o} type="button" variant={on.includes(o) ? "default" : "outline"} aria-pressed={on.includes(o)} className={cn("h-auto min-h-12 max-w-full shrink px-4 py-2 text-left text-lg font-medium whitespace-normal", !on.includes(o) && "bg-card")} onClick={() => tap(o)}>
              {many && on.includes(o) && <CheckIcon className="size-5" />}
              {o}
            </Button>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1.5">
      {title}
      {input.kind === "long" || input.kind === "text" ? (
        <div className={cn("flex min-h-12.5 items-center gap-1 rounded-lg border border-input bg-card pr-2 transition-colors focus-within:border-ring", input.kind === "long" && "items-end pb-2")}>
          <Textarea
            aria-label={input.label}
            rows={1}
            maxLength={4000}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              // a short answer is one line: Enter goes on with the form
              if (input.kind !== "text" || e.key !== "Enter" || e.nativeEvent.isComposing) return;
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }}
            className={cn("max-h-48 resize-none border-0 bg-transparent px-3.5 py-2.5 text-lg shadow-none focus-visible:ring-0 md:text-lg dark:bg-transparent", input.kind === "long" ? "min-h-24" : "min-h-12")}
          />
          {/* a few words, not a sentence: no full stop */}
          <VoiceInput onText={(t) => onChange(joined(value, input.kind === "text" ? t.replace(/[.।]$/, "") : t))} />
        </div>
      ) : (
        <Input aria-label={input.label} type={input.kind === "date" ? "date" : "text"} inputMode={input.kind === "number" ? "decimal" : undefined} autoComplete="off" className={cn("h-12", box)} maxLength={1000} value={value} onChange={(e) => onChange(e.target.value)} />
      )}
    </div>
  );
}
