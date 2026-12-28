"use client";

// The free trial is used up mid-chat: what Emplio has done so far, and the plans. What they just asked is kept for after
// they pay (cloud thanks-page.tsx starts it), as a refused message isn't saved in the chat.
import { SeePlans } from "@cloud/client";
import type { UIMessage } from "ai";
import { CheckIcon } from "lucide-react";
import { SAY_LATER } from "@/components/chat/attachments";
import { useConversations } from "@/lib/api";

export function TrialOver({ chatId, asked, owner }: { chatId: string; asked?: UIMessage; owner: boolean }) {
  const done = (useConversations().data ?? []).filter((c) => c.id !== chatId && c.kind !== "main" && c.title).slice(0, 3);
  const later = () => {
    const text = asked?.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n").trim();
    if (!text) return;
    try {
      sessionStorage.setItem(SAY_LATER, JSON.stringify({ text, files: asked!.parts.filter((p) => p.type === "file") }));
    } catch {}
  };
  return (
    <div className="grid gap-4 rounded-3xl border bg-card p-5">
      <div>
        <p className="text-lg leading-snug font-semibold">Your free trial is used up</p>
        <p className="mt-1 text-muted-foreground">{owner ? "Pick a plan and Emplio starts on this next." : "The owner can pick a plan, and Emplio carries on."}</p>
      </div>
      {done.length > 0 && (
        <ul className="grid gap-2" aria-label="Done so far">
          <li className="text-sm text-muted-foreground">Done so far</li>
          {done.map((c) => (
            <li key={c.id} className="flex items-start gap-2">
              <CheckIcon className="mt-1 size-4 shrink-0 text-primary" />
              <span className="min-w-0">{c.title}</span>
            </li>
          ))}
        </ul>
      )}
      {owner && <SeePlans onOpen={later} />}
    </div>
  );
}
