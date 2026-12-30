// Before a chat starts a job: is this more of one it already has, or work there's a saved job for? The rule alone wasn't kept
// (Dec 30: "mark the clicks" started a second job beside the one that took the pictures). So the first try starts nothing: it
// shows what's there already, once a reply. What to do with it is Emplio's call; nothing here decides it.
import type { Role } from "@emplio/shared";
import { count } from "./records";
import { jobsLike, pastLike } from "./saved-jobs";
import { startedIn } from "./tasks";

type Who = { workspaceId: string; userId: string; role: Role };
type Seen = { began: Date; shown: Set<string>; held?: object; started?: object };
const replies = new WeakMap<object, Seen>();
const HERE = 6;

// reply, step: the same objects all through a reply, and one command or program of it. work.job: a saved job it's about to start
export async function lookFirst(w: Who, chatId: string, reply: object, step: object, work: { title: string; about?: string; job?: string; clients?: string[] }): Promise<string | null> {
  const r = replies.get(reply) ?? { began: new Date(), shown: new Set<string>() };
  replies.set(reply, r);
  // several jobs in one go: all of them or none, never half
  if (r.started === step) return null;
  const mine = (await startedIn(chatId)).filter((t) => t.createdAt < r.began && !t.repeatKey);
  // a saved job is only ever the same work as a go of itself, for the same client
  const here = (work.job ? mine.filter((t) => t.job === work.job && (work.clients?.length ? work.clients.includes(t.clientId ?? "") : !t.clientId)) : mine).slice(0, HERE);
  const [saved, past] = work.job ? [[], []] : await Promise.all([jobsLike(w, work.about ?? work.title), pastLike(w, work.title, chatId)]);
  const ids = [...here.map((t) => t.id), ...saved.map((j) => j.key), ...past.map((t) => t.id)];
  if (r.held !== step && ids.every((id) => r.shown.has(id))) {
    r.started = step;
    return null;
  }
  ids.forEach((id) => r.shown.add(id));
  r.held = step;
  return [
    `error: not started yet: "${work.title}". Look first at the work that's there already:`,
    ...(here.length ? ["From this chat:", ...here.map((t) => `- ${t.id.slice(0, 8)} ${t.status === "review" ? "done" : t.status}: ${t.title}`)] : []),
    ...(saved.length ? [`${count(saved.length, "saved job")} close to it:`, ...saved.map((j) => `- ${j.name}${j.hint ? ` (${j.hint})` : ""}`)] : []),
    ...(past.length ? ["Done before, in another chat:", ...past.map((t) => `- ${t.chat!.slice(0, 8)} ${t.title}${t.doneAt ? ` (${t.doneAt.toISOString().slice(0, 10)})` : ""}`)] : []),
    "Which is it? Go by what they want, not by the words:",
    ...(here.length ? ["- more of one from this chat, a change to it or to a file it made, whoever does it best: `emplio tasks answer <id> \"<all they said for it>\"`. It has a browser, the files and all it learned"] : []),
    ...(saved.length ? ["- the kind of work a saved job does: `emplio jobs start \"<name>\" --title \"<this one, in a few words>\" --note \"<what's different this time>\"`. What's only for this time never changes the job itself"] : []),
    ...(past.length ? ["- like one done before: start it, its notes saying which (`emplio history show <id>` has how it went)"] : []),
    "- none of these: run the same again, and it starts",
    ...(ids.length > 1 ? ["Two fit equally well: ask them which, with `emplio ask`."] : []),
  ].join("\n");
}
