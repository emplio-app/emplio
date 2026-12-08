"use client";

// A quote in a reply is Emplio showing a draft or a message it means to send: shown as the message itself (plain,
// not a grey quote), with what can be done with it. Copy; Change puts it in the message box as a quote to answer
// (quote.tsx), so the change is about this draft; Send this asks Emplio to send exactly these words.
// Only in a chat (DraftQuoteContext); anywhere else a quote stays a plain quote.
import { CheckIcon, CopyIcon, PencilIcon, SendIcon } from "lucide-react";
import { createContext, useContext, useRef, useState, type ComponentProps } from "react";
import { Button } from "@/components/ui/button";

export const DraftQuoteContext = createContext<{ send: (label: string, draft: string) => void; change: (draft: string) => void; done?: boolean } | null>(null);

export function DraftQuote({ children, className: _c, ...props }: ComponentProps<"blockquote">) {
  const act = useContext(DraftQuoteContext);
  const ref = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);
  if (!act) return <blockquote {...props}>{children}</blockquote>;
  const text = () => ref.current?.innerText.trim() ?? "";
  return (
    <div className="not-prose my-3 flex flex-col gap-1 rounded-xl border bg-card px-4 py-3 text-sm">
      <div ref={ref} className="leading-relaxed [&_p]:my-1 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0">
        {children}
      </div>
      <div className="-mx-2 -mb-1 flex flex-wrap items-center gap-1 pt-1">
        {!act.done && (
          <>
            <Button variant="ghost" size="xs" onClick={() => act.send("Send this", text())}>
              <SendIcon /> Send this
            </Button>
            <Button variant="ghost" size="xs" onClick={() => act.change(text())}>
              <PencilIcon /> Change
            </Button>
          </>
        )}
        <Button
          variant="ghost"
          size="xs"
          onClick={() => void navigator.clipboard.writeText(text()).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))}
        >
          {copied ? <CheckIcon /> : <CopyIcon />} {copied ? "Copied" : "Copy"}
        </Button>
      </div>
    </div>
  );
}
