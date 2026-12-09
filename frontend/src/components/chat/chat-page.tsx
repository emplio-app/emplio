"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ChatJob } from "@emplio/shared";
import type { UIMessage } from "ai";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useRef } from "react";
import { useDraft } from "@/components/chat/draft";
import { ChatView } from "@/components/chat/chat-view";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { api, takeChatEarly } from "@/lib/api";

// job: a job's own chat (opening it puts it in the sidebar, under Chat)
type ConversationResponse = { id: string; title: string; messages: UIMessage[]; older: string | null; job?: ChatJob };

export function ChatPage() {
  const { id } = useParams<{ id?: string[] }>();
  const { draftId, newDraft } = useDraft();
  const conversationId = id?.[0];

  // The draft this page is showing. After the first send the draft moves itself to /chat/<id> without remounting,
  // so that address stays the live draft here. Anywhere else, including coming back to that address later, the
  // chat is a saved one and loads from the server; matching the global draftId alone showed it empty.
  const shownDraft = useRef<string | null>(null);
  const isDraft = !conversationId || (conversationId === shownDraft.current && conversationId === draftId);
  shownDraft.current = isDraft ? draftId : null;
  // Any saved chat opened retires the draft: its id is (or may become) a real conversation, so the next new chat
  // needs a fresh one.
  useEffect(() => {
    if (conversationId && conversationId !== shownDraft.current) newDraft();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the open chat changes
  }, [conversationId]);

  const { data, error } = useQuery({
    queryKey: ["conversation", conversationId],
    // opened from a search result: all of it, so the message is there to show
    queryFn: () =>
      location.hash.startsWith("#m-")
        ? api<ConversationResponse>(`/conversations/${conversationId}?limit=5000`)
        : takeChatEarly(conversationId!, () => api<ConversationResponse>(`/conversations/${conversationId}`)),
    enabled: !isDraft,
    staleTime: 0,
    gcTime: 0,
  });

  // opening a job's chat put it in the sidebar, under Chat
  const queryClient = useQueryClient();
  const jobId = data?.job?.id;
  useEffect(() => {
    if (jobId) void queryClient.invalidateQueries({ queryKey: ["jobs"] });
  }, [jobId, queryClient]);

  if (isDraft) return <ChatView key={draftId} id={draftId} initialMessages={[]} isNew />;

  if (error)
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
        <p className="font-heading text-lg font-semibold">Conversation not found</p>
        <p className="text-sm text-muted-foreground">It may have been deleted.</p>
        <Button variant="outline" nativeButton={false} render={<Link href="/home" />}>
          Back to Home
        </Button>
      </div>
    );

  if (!data)
    return (
      <div className="flex flex-1 items-center justify-center text-muted-foreground">
        <Spinner />
      </div>
    );

  return <ChatView key={data.id} id={data.id} title={data.title} initialMessages={data.messages} initialOlder={data.older} job={data.job} />;
}
