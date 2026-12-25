"use client";

import type { SentFrom } from "@emplio/shared";
import { uuid } from "@/lib/utils";
import { createContext, useCallback, useContext, useState } from "react";

// Id for the not-yet-saved chat shown at /chat. It becomes the conversation id on first send.
// from: the page it was opened from and what was open there, told to Emplio with the first message
type Draft = { draftId: string; from?: SentFrom };
const DraftContext = createContext<(Draft & { newDraft: (from?: SentFrom) => void }) | null>(null);

export const useDraft = () => useContext(DraftContext)!;

export function DraftProvider({ children }: { children: React.ReactNode }) {
  const [draft, setDraft] = useState<Draft>(() => ({ draftId: uuid() }));
  const newDraft = useCallback((from?: SentFrom) => setDraft({ draftId: uuid(), from }), []);
  return <DraftContext.Provider value={{ ...draft, newDraft }}>{children}</DraftContext.Provider>;
}
