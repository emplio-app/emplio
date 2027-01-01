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
  // they wrote to one that was finished or stopped: it's on it again. One that's waiting asked them mid-reply, and still does
  if (t.replying && t.status !== "waiting") return { state: "doing", label: "Doing now" };
  // it only started a job, and that one is still going
  if (t.following) return t.following === "waiting" ? { state: "needs", label: "Needs you" } : { state: "doing", label: "Doing now" };
  // (one only to read is on Home till they've seen it, and needs nothing of them)
  if (t.status === "done" || (t.status === "review" && !t.toCheck)) return { state: "done", label: "Done" };
  if (t.status === "waiting" || t.status === "review") return { state: "needs", label: "Needs you" };
  if (t.status === "cancelled") return { state: "stopped", label: "Stopped" };
  if (t.status === "todo" && t.dueAt && !t.running) return { state: "later", label: `${t.summary ? "Tries again" : "Starts"} ${dayText(t.dueAt).replace(/^To/, "to")}` };
  return { state: "doing", label: "Doing now" };
}
// what came of a job, in one line: the rest of its lines are on its card and in its chat
export const headline = (summary?: string | null) => summary?.split("\n")[0]!.replace(/:$/, "");
// it has a run behind it or under way, so its chat has something to see
const begun = (t: Task) => !t.following && !!t.workConversationId && !t.assigneeId && (t.status !== "todo" || !!t.job || !!t.summary);

// The chat they share with their phone goes by that app's name; without one, it's a chat like any other
export const chatName = (c: ConversationSummary) => (c.kind !== "main" || c.channel === "web" ? c.title : c.channel === "whatsapp" ? "WhatsApp" : "Telegram");

// One job started for many clients is one piece of work: the same job, the same day
// ponytail: told by the day; a mark on the tasks themselves if two rounds in one day must stay apart
export const batchOf = (t: Task) => (t.job && t.client && !t.assigneeId ? `${t.job} ${t.createdAt.slice(0, 10)}${t.byItself ? " itself" : ""}` : t.id);
export const batchHref = (key: string) => `/chats?of=${encodeURIComponent(key)}`;
export const doneOf = (g: Task[]) => `${g.filter((t) => t.status === "done").length} of ${g.length} done`;

// Chats and jobs together, newest first: a job is a chat Emplio works in. Someone else's jobs aren't among yours.
// own: they started it (a job begun from a chat is in that chat, one that ran by itself only under See all)
export type Recent = { id: string; href: string; title: string; client: string | null; at: string; state: State | "new" | null; label: string; own: boolean; chat?: ConversationSummary; task?: Task; batch?: Recent[] };
export function useRecent(old?: Task[]) {
  const me = useMe().data?.user.id;
  const chats = useConversations().data;
  const latest = useTasks().data;
  const tasks = old ?? latest;
  // jobs started from a chat are in that chat, not a row of their own: its row says how they're going (backend workingFrom)
  const inside = Map.groupBy((latest ?? []).filter((t) => t.conversationId && t.workConversationId && !t.assigneeId && !t.byItself && t.requesterId === me), (t) => t.conversationId!);
  const has = (c: ConversationSummary, status: Task["status"]) => !!inside.get(c.id)?.some((t) => t.status === status);
  const ofChat = (c: ConversationSummary): Recent => ({
    id: c.id,
    href: `/chat/${c.id}`,
    own: true,
    title: chatName(c),
    client: null,
    at: c.updatedAt,
    chat: c,
    ...(c.waiting || (!c.running && has(c, "waiting")) ? { state: "needs", label: "Needs you" } : c.running || has(c, "doing") ? { state: "doing", label: "Working" } : c.unread ? { state: "new", label: "New reply" } : { state: null, label: "" }),
  });
  const ofTask = (t: Task): Recent => ({ id: t.workConversationId!, href: `/chat/${t.workConversationId}`, own: !t.byItself && !t.conversationId, title: t.title, client: t.clientName, at: t.doneAt ?? t.updatedAt, task: t, ...stateOf(t) });
  const newest = (a: Recent, b: Recent) => b.at.localeCompare(a.at);
  const batches = Map.groupBy((tasks ?? []).filter((t) => begun(t) && (!t.requesterId || t.requesterId === me)), batchOf);
  const items: Recent[] = [
    ...(chats ?? []).filter((c) => !c.archived).map(ofChat),
    ...[...batches].map(([key, g]): Recent => {
      const batch = g.map(ofTask).sort(newest);
      const first = batch[0]!;
      if (g.length === 1) return first;
      const state = (["needs", "doing", "later", "done", "stopped"] as const).find((s) => batch.some((r) => r.state === s))!;
      return { ...first, id: key, href: batchHref(key), client: `${g.length} clients`, state, label: state === "needs" ? `${doneOf(g)}, needs you` : doneOf(g), batch };
    }),
  ].sort(newest);
  return { ready: !!chats && !!tasks, items, hidden: (chats ?? []).filter((c) => c.archived).map(ofChat) };
}

// Stop, for good, and Start again. Asked first: one tap shouldn't end work that's half done
export const canStop = (t: Task) => !t.assigneeId && (["doing", "waiting"].includes(t.status) || (t.status === "todo" && begun(t)) || t.replying);
export function useStop() {
  const queryClient = useQueryClient();
  const [dialog, confirm] = useConfirm();
  const refresh = () => Promise.all([tasksQueryKey, conversationsQueryKey].map((queryKey) => queryClient.invalidateQueries({ queryKey })));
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
  };
}
