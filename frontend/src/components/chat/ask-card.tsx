"use client";

import type { AskCard as Card } from "@emplio/shared";
import { CheckIcon } from "lucide-react";
import { createContext, useContext, useState } from "react";
import { Questions } from "@/components/chat/answer-bar";
import { ChatSendContext } from "@/components/chat/connect-card";

// What the person said right after this reply (their answer to a question in it), or undefined while unanswered.
export const ReplyContext = createContext<string | undefined>(undefined);
// Questions the answer bar is showing (answer-bar.tsx): here in the reply they'd only say it twice
export const InBarContext = createContext<Set<string>>(new Set());

// Emplio's questions (emplio ask) in the reply that asked them: once answered, each with what was said, a line or two;
// the ones the bar isn't showing can still be answered here. The answer is the person's next message
export function AskCard({ cards }: { cards: Card[] }) {
  const send = useContext(ChatSendContext);
  const reply = useContext(ReplyContext);
  const inBar = useContext(InBarContext);
  const [sent, setSent] = useState<string>();
  const text = (reply ?? sent)?.trim();
  if (text === undefined) {
    if (cards.every((c) => inBar.has(c.id))) return null;
    return (
      <section className="flex w-full max-w-lg flex-col gap-3 rounded-3xl border bg-card p-4 text-base">
        <Questions cards={cards} tell={(t) => (setSent(t), send?.(t))} typed />
      </section>
    );
  }
  // several go as one message, "question answer" a line
  const given = (c: Card) => (cards.length === 1 ? text : text.split("\n").find((l) => l.startsWith(c.question))?.slice(c.question.length).trim());
  return (
    <div className="flex w-full max-w-lg flex-col gap-2 text-sm">
      {cards.map((c) => (
        <div key={c.id} className="flex items-start gap-2">
          <CheckIcon className="mt-0.5 size-4 shrink-0 text-primary" />
          <span className="min-w-0">
            <span className="line-clamp-2 text-muted-foreground">{c.question}</span>
            {/* one that was typed is their message, right below */}
            {(c.options.includes(given(c) ?? "") || cards.length > 1) && <span className="line-clamp-2 font-medium">{given(c) || "Answered below"}</span>}
          </span>
        </div>
      ))}
    </div>
  );
}
