// Where Emplio Cloud plugs in. The cloud/ folder, when a checkout has it, swaps in
// its own computer, browser, file storage, records database and billing, and adds its own routes and background
// work. A checkout without it runs the open parts below: Docker computers, Chromium, files on disk, SQLite files,
// nothing metered.
import type { JobInput } from "@emplio/shared";
import type { LanguageModelMiddleware } from "ai";
import type { FastifyInstance } from "fastify";
import * as browserHost from "./browser-host";
import * as computer from "./computer";
import * as credit from "./credit";
import * as storage from "./storage";

// A ready-made job (saved-jobs.ts). {month}, {year}, {quarter} and {fy} in its words are the month the work is about: the
// one before it's due. day: the day of the month it's due (months: only those; days: another day in that month).
// filing: may be done late, so it stays this month's when the day has passed
export type ReadyMade = { key: string; group: string; name: string; hint: string; brief: string; inputs?: JobInput[]; skills?: string[]; monthly?: boolean; day?: number; days?: Record<number, number>; months?: number[]; filing?: boolean; homeOnly?: boolean; proof?: Proof };
// What's there once it's really done, looked for by the server (job-tools.ts unproven): a file of one of these kinds shown in the
// chat, words a step printed (a regular expression), and how that's said to the AI when it's missing
export type Proof = { files: string[]; seen?: string; what: string };

type Who = { workspaceId: string; userId: string; role: "owner" | "admin" | "member" };

// The browser a sign-up happened in: Meta's own cookies from our website (_fbp, and _fbc after an ad click), IP and browser
export type Visit = { fbp?: string; fbc?: string; ip?: string; agent?: string };

export const cloud = {
  computer: computer as Pick<typeof computer, "COMPUTER_USD_PER_SECOND" | "findBoxes" | "wakeBox" | "createBox" | "previewNote">,
  browser: browserHost as Pick<
    typeof browserHost,
    "BROWSER_KIND" | "startHosted" | "useProxy" | "listHosted" | "stopHosted" | "hostedDownloads" | "browserHostRoutes"
  >,
  storage: storage as typeof storage,
  credit: {
    chargeQuietly: credit.chargeQuietly,
    pausedReason: credit.pausedReason,
    // background work held off by a pause (channels heldBack): tell whoever needs to know
    notePaused: async (_workspaceId: string, _reason: string) => {},
  },
  // each business's records database (database.ts): a local SQLite file unless `create` makes one elsewhere
  records: {
    // part of every database's name
    group: "dev",
    authToken: undefined as string | undefined,
    create: undefined as ((name: string) => Promise<string>) | undefined,
    // `emplio db restore <when>`: the reply to show
    restore: undefined as ((who: Who, when: string, conversationId: string | null) => Promise<string>) | undefined,
  },
  // a fixed sign-in code for this address instead of an emailed one, or null
  fixedCode: (_email: string): string | null => null,
  // a person just made a business (signing up, or "New business"): the cloud gives a first one its free trial.
  // `visit` is the browser it happened in, so the cloud can tell an ad network which ad click it came from.
  onBusinessCreated: async (_workspaceId: string, _userId: string, _visit?: Visit) => {},
  // a step of signing in (asked for a code, typed a wrong one, signed in), for seeing where people drop off. `key`
  // is the same for one person's tries and is never their email or number
  onLogin: (_event: "login_started" | "login_code_wrong" | "login_done", _key: string, _method: "google" | "email" | "phone") => {},
  // a finished piece of work someone can use (a file made, an app action done, an agent's job done, a repeating task
  // set up): the cloud counts a business's first one
  onWork: (_workspaceId: string, _userId: string | null, _kind: "file" | "app" | "agent" | "automation") => {},
  // the business's plan (starter, growth, pro), "trial" before it pays, "none" once a plan has ended, or null where
  // nothing is sold: then nothing is
  // held back by plan (an app's `plans`, integrations/own)
  plan: async (_workspaceId: string): Promise<string | null> => null,
  // models a business may run: a Quality choice it's held to, or null for any
  models: {
    lock: async (_workspaceId: string): Promise<{ modelSet: string } | null> => null,
  },
  // extra layers around a model, innermost last (models.ts); ownKey: the call is on the business's own key
  wrapModel: (_id: string, _ownKey: boolean): LanguageModelMiddleware[] => [],
  // ready-made jobs for each kind of business (shared kinds.ts); "other" for the rest
  jobPacks: {} as Record<string, ReadyMade[]>,
  routes: [] as ((app: FastifyInstance) => Promise<void>)[],
  // started once the server is listening
  jobs: [] as (() => void)[],
};
export type Cloud = typeof cloud;

// The server's entry calls this first, before any route is registered.
export async function loadCloud() {
  // a file URL, not its .pathname: on Windows that is "/C:/…", which isn't a path
  const entry = new URL("../../cloud/backend/index.ts", import.meta.url);
  if (!(await Bun.file(entry).exists())) return false;
  const { plug } = (await import(entry.href)) as { plug: (c: Cloud) => void | Promise<void> };
  await plug(cloud);
  return true;
}
