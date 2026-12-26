"use client";

import type { ConversationSummary, Task } from "@emplio/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useConfirm } from "@/components/confirm";
import { api, conversationsQueryKey, tasksQueryKey, useConversations, useMe, useTasks } from "@/lib/api";
import { dayText } from "@/lib/when";

// How one of Emplio's jobs is going, in the same few words wherever it shows
export type State = "doing" | "needs" | "later" | "stopped" | "done";
export function stateOf(t: Task): { state: State; label: string } {
  if (t.status === "done") return { state: "done", label: "Done" };
  if (t.status === "waiting" || t.status === "review") return { state: "needs", label: "Needs you" };
  if (t.status === "cancelled") return t.replying ? { state: "doing", label: "Doing now" } : { state: "stopped", label: "Stopped" };
  if (t.status === "todo" && t.dueAt && !t.running) return { state: "later", label: `${t.summary ? "Tries again" : "Starts"} ${dayText(t.dueAt).replace(/^To/, "to")}` };
  return { state: "doing", label: "Doing now" };
}
// it has a run behind it or under way, so its chat has something to see
const begun = (t: Task) => !!t.workConversationId && !t.assigneeId && (t.status !== "todo" || !!t.job || !!t.summary);

// Chats and jobs together, newest first: a job is a chat Emplio works in. Someone else's jobs aren't among yours
export type Recent = { id: string; title: string; client: string | null; at: string; state: State | "new" | null; label: string; chat?: ConversationSummary; task?: Task };
export function useRecent() {
  const me = useMe().data?.user.id;
  const chats = useConversations().data;
  const tasks = useTasks().data;
  const main = chats?.find((c) => c.kind === "main");
  const ofChat = (c: ConversationSummary): Recent => ({
    id: c.id,
    title: c.kind === "main" ? "Main chat" : c.title,
    client: null,
    at: c.updatedAt,
    chat: c,
    ...(c.waiting ? { state: "needs", label: "Needs you" } : c.running ? { state: "doing", label: "Working" } : c.unread ? { state: "new", label: "New reply" } : { state: null, label: "" }),
  });
  const items: Recent[] = [
    ...(chats ?? []).filter((c) => c.kind !== "main" && !c.archived).map(ofChat),
    ...(tasks ?? []).filter((t) => begun(t) && (!t.requesterId || t.requesterId === me)).map((t) => ({ id: t.workConversationId!, title: t.title, client: t.clientName, at: t.doneAt ?? t.updatedAt, task: t, ...stateOf(t) })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return { ready: !!chats && !!tasks, main: main && ofChat(main), items, hidden: (chats ?? []).filter((c) => c.kind !== "main" && c.archived).map(ofChat) };
}

// The short list under the menu: a finished job leaves it once they've seen how it ended, a stopped one at once (both stay
// under Done and See all). The one that's open stays till they leave it
export const still = (open: string) => (r: Recent) => (r.state !== "done" && r.state !== "stopped") || (r.state === "done" && !!r.task?.unread) || open === `/chat/${r.id}`;

// Stop, for good, and Start again. Asked first: one tap shouldn't end work that's half done
export const canStop = (t: Task) => !t.assigneeId && (["doing", "waiting"].includes(t.status) || (t.status === "todo" && begun(t)) || t.replying);
export function useStop() {
  const queryClient = useQueryClient();
  const [dialog, confirm] = useConfirm();
  const refresh = () => Promise.all([tasksQueryKey, conversationsQueryKey, ["working"]].map((queryKey) => queryClient.invalidateQueries({ queryKey })));
  const again = useMutation({
    mutationFn: (t: Task) => api<Task>(`/tasks/${t.id}/start`, {}),
    onError: (e) => toast.error(e.message),
    onSettled: refresh,
  });
  // what it finished is fine: Looks good in its chat, as on its card on Home (need.tsx)
  const accept = useMutation({
    mutationFn: (t: Task) => api<Task>(`/tasks/${t.id}`, { status: "done" }, "PATCH"),
    onSuccess: (_, t) => toast("Done", { description: t.title }),
    onError: (e) => toast.error(e.message),
    onSettled: refresh,
  });
  const stop = useMutation({
    mutationFn: ({ path, body, method }: { path: string; title: string; body: object; method: "POST" | "PATCH" }) => api(path, body, method),
    onSuccess: (_, { title }) => toast("Stopped", { description: title }),
    onError: (e) => toast.error(e.message),
    onSettled: refresh,
  });
  const ask = (title: string, how: { path: string; body?: object; method?: "POST" | "PATCH" }) =>
    confirm({
      title: `Stop "${title}"?`,
      description: "Emplio stops now and won't try again by itself. Work already finished stays.",
      action: "Stop",
      onConfirm: () => stop.mutate({ title, body: {}, method: "POST", ...how }),
    });
  return {
    dialog,
    again,
    accept,
    // a reply it's giving in the chat of one that's finished or stopped: only that ends
    stopTask: (t: Task) => ask(t.title, ["todo", "doing", "waiting"].includes(t.status) ? { path: `/tasks/${t.id}`, body: { status: "cancelled" }, method: "PATCH" } : { path: `/conversations/${t.workConversationId}/stop` }),
    stopChat: (c: { id: string; title: string }) => ask(c.title, { path: `/conversations/${c.id}/stop` }),
    stopWork: (w: { id: string; name: string }) => ask(w.name, { path: `/jobs/${w.id}/stop` }),
  };
}
