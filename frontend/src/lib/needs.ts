"use client";

import type { ConversationSummary, Task } from "@emplio/shared";
import { useConversations, useMe, useTasks } from "@/lib/api";
import { daysAway } from "@/lib/when";

// left alone for a week: it stays on the Tasks page, and stops being asked about here
const fresh = (at: string) => daysAway(at) >= -7;

// What's waiting on this person, wherever it was asked: Home's "Needs you", and the count beside Home in the menu.
export function useNeeds() {
  const me = useMe().data?.user.id;
  const tasks = useTasks();
  const conversations = useConversations();
  const mine = (t: Task) => (t.assigneeId === me && ["todo", "doing", "waiting"].includes(t.status) && !!t.dueAt && daysAway(t.dueAt) <= 0 && fresh(t.dueAt)) || (!t.assigneeId && (t.status === "waiting" || (t.status === "review" && !t.replying && !t.following)) && t.requesterId === me && fresh(t.updatedAt));
  const due = (tasks.data ?? []).filter(mine).sort((a, b) => Number(!!a.assigneeId) - Number(!!b.assigneeId) || (a.dueAt ?? "9").localeCompare(b.dueAt ?? "9"));
  const asked = new Set(due.map((t) => t.workConversationId));
  const chats: ConversationSummary[] = (conversations.data ?? []).filter((c) => c.waiting && fresh(c.updatedAt) && !asked.has(c.id));
  return { tasks: due, chats, count: due.length + chats.length, ready: !!tasks.data && !!conversations.data };
}
