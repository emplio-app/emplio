// GitLab telling us about a project's events the moment they happen. One webhook per connection and project, at
// /webhooks/app/gitlab/<connection>/<project id>, carrying the events its automations need. Things GitLab has no
// webhook for are in polls/gitlab.ts.
// ponytail: projects only; a group-wide webhook needs GitLab Premium and the group's Owner role
import { createHmac, timingSafeEqual } from "node:crypto";
import type { ActionDetail } from "@emplio/shared";
import { AppsError } from "../../types";
import type { Delivery, WebhookEvent } from "../index";
import { call, type Send } from "../openapi";
import { api } from "./api";

type Payload = Record<string, any>;

const ZERO = /^0+$/;
const attrs = (p: Payload) => p.object_attributes ?? {};
const labels = (p: Payload): string[] => (p.labels ?? attrs(p).labels ?? []).map((l: Payload) => l.title);

// What one setting (config: in the automation's file) reads off an event; set, only events with that value start a run.
const FILTERS: Record<string, { type: string; description: string; read(p: Payload): unknown }> = {
  branch: {
    type: "string",
    description: "Only this branch (a merge request's: the branch it merges into)",
    read: (p) =>
      p.object_kind === "merge_request"
        ? attrs(p).target_branch
        : p.object_kind === "build"
          ? p.ref
          : p.object_kind === "pipeline"
            ? attrs(p).ref
            : p.ref?.replace("refs/heads/", ""),
  },
  issue_iid: {
    type: "number",
    description: "Only this issue (its number in the project, as in #12)",
    read: (p) => (p.object_kind === "note" ? p.issue?.iid : attrs(p).iid),
  },
  merge_request_iid: {
    type: "number",
    description: "Only this merge request (its number in the project, as in !12)",
    read: (p) => (p.object_kind === "note" ? p.merge_request?.iid : attrs(p).iid),
  },
  environment: {
    type: "string",
    description: "Only this environment (production, staging…)",
    read: (p) => p.environment ?? attrs(p).environment,
  },
  author: {
    type: "string",
    description: "Only what this GitLab username did",
    read: (p) => p.user_username ?? p.user?.username,
  },
};
const PATH = {
  name: "path",
  type: "string",
  required: false,
  description: "Only changes to this file, or to anything in this folder",
};
const LABEL = {
  name: "label",
  type: "string",
  required: false,
  description: "Only issues or merge requests with this label",
};

const changed = (p: Payload): string[] => (p.commits ?? []).flatMap((c: Payload) => [...(c.added ?? []), ...(c.modified ?? []), ...(c.removed ?? [])]);
const inPath = (file: string, path: string) => file === path || file.startsWith(`${path.replace(/\/$/, "")}/`);

// [our name, GitLab's object_kind, the webhook's switches it needs, description, its settings, any further test]
type Row = [string, string, string[], string, string[], ((p: Payload) => boolean)?];
const ISSUES = ["issues_events", "confidential_issues_events"];
const NOTES = ["note_events", "confidential_note_events"];
const issue = (action?: string) => (p: Payload) => !action || attrs(p).action === action;
const note = (type: string) => (p: Payload) => attrs(p).noteable_type === type;
const status = (field: string, value: string) => (p: Payload) => (p[field] ?? attrs(p)[field]) === value;
const ROWS: Row[] = [
  ["push_event", "push", ["push_events"], "Commits are pushed to a project", ["branch", "path", "author"]],
  ["branch_created", "push", ["push_events"], "A branch is created", ["author"], (p) => ZERO.test(p.before ?? "")],
  ["branch_deleted", "push", ["push_events"], "A branch is deleted", ["author"], (p) => ZERO.test(p.after ?? "")],
  ["tag_created", "tag_push", ["tag_push_events"], "A tag is pushed", ["author"], (p) => !ZERO.test(p.after ?? "")],
  ["tag_deleted", "tag_push", ["tag_push_events"], "A tag is deleted", ["author"], (p) => ZERO.test(p.after ?? "")],
  ["issue_created", "issue", ISSUES, "An issue is opened", ["label", "author"], issue("open")],
  ["issue_updated", "issue", ISSUES, "An issue changes: edited, labelled, assigned or moved", ["issue_iid", "label", "author"], issue("update")],
  ["issue_closed", "issue", ISSUES, "An issue is closed", ["issue_iid", "label", "author"], issue("close")],
  ["issue_reopened", "issue", ISSUES, "An issue is reopened", ["issue_iid", "label", "author"], issue("reopen")],
  ["issue_event", "issue", ISSUES, "Anything happens to an issue: opened, changed, closed or reopened", ["issue_iid", "label", "author"]],
  [
    "issue_comment_created",
    "note",
    NOTES,
    "A comment is added to an issue, including one Emplio posts itself (check the author if the run replies)",
    ["issue_iid", "author"],
    note("Issue"),
  ],
  [
    "merge_request_comment_created",
    "note",
    NOTES,
    "A comment is added to a merge request, including one Emplio posts itself (check the author if the run replies)",
    ["merge_request_iid", "author"],
    note("MergeRequest"),
  ],
  ["commit_comment_created", "note", NOTES, "A comment is added to a commit", ["author"], note("Commit")],
  ["snippet_comment_created", "note", NOTES, "A comment is added to a code snippet", ["author"], note("Snippet")],
  ["merge_request_opened", "merge_request", ["merge_requests_events"], "A merge request is opened", ["branch", "label", "author"], issue("open")],
  [
    "merge_request_updated",
    "merge_request",
    ["merge_requests_events"],
    "A merge request changes: edited, labelled, new commits or reviewers",
    ["branch", "merge_request_iid", "label", "author"],
    issue("update"),
  ],
  ["merge_request_merged", "merge_request", ["merge_requests_events"], "A merge request is merged", ["branch", "merge_request_iid", "label", "author"], issue("merge")],
  [
    "merge_request_closed",
    "merge_request",
    ["merge_requests_events"],
    "A merge request is closed without merging",
    ["branch", "merge_request_iid", "label", "author"],
    issue("close"),
  ],
  ["merge_request_reopened", "merge_request", ["merge_requests_events"], "A merge request is reopened", ["branch", "merge_request_iid", "label", "author"], issue("reopen")],
  ["merge_request_approval_added", "merge_request", ["merge_requests_events"], "Someone approves a merge request", ["branch", "merge_request_iid", "author"], issue("approval")],
  ["merge_request_approved", "merge_request", ["merge_requests_events"], "A merge request has all the approvals it needs", ["branch", "merge_request_iid"], issue("approved")],
  [
    "merge_request_approval_removed",
    "merge_request",
    ["merge_requests_events"],
    "Someone takes back their approval of a merge request",
    ["branch", "merge_request_iid", "author"],
    (p) => ["unapproval", "unapproved"].includes(attrs(p).action),
  ],
  ["merge_request_event", "merge_request", ["merge_requests_events"], "Anything happens to a merge request", ["branch", "merge_request_iid", "label", "author"]],
  ["pipeline_status_changed", "pipeline", ["pipeline_events"], "A CI/CD pipeline starts, moves on or finishes", ["branch"]],
  ["pipeline_succeeded", "pipeline", ["pipeline_events"], "A CI/CD pipeline passes", ["branch"], status("status", "success")],
  ["pipeline_failed", "pipeline", ["pipeline_events"], "A CI/CD pipeline fails", ["branch"], status("status", "failed")],
  ["job_status_changed", "build", ["job_events"], "A CI/CD job is queued, starts or finishes", ["branch"]],
  ["job_failed", "build", ["job_events"], "A CI/CD job fails", ["branch"], status("build_status", "failed")],
  ["deployment_status_changed", "deployment", ["deployment_events"], "A deployment starts, succeeds, fails or is cancelled", ["environment"]],
  ["deployment_succeeded", "deployment", ["deployment_events"], "A deployment succeeds", ["environment"], status("status", "success")],
  ["deployment_failed", "deployment", ["deployment_events"], "A deployment fails", ["environment"], status("status", "failed")],
  ["release_created", "release", ["releases_events"], "A release is published", [], (p) => p.action === "create"],
  ["release_updated", "release", ["releases_events"], "A release is edited", [], (p) => p.action === "update"],
  ["release_deleted", "release", ["releases_events"], "A release is removed", [], (p) => p.action === "delete"],
  ["wiki_page_created", "wiki_page", ["wiki_page_events"], "A wiki page is added", ["author"], issue("create")],
  ["wiki_page_changed", "wiki_page", ["wiki_page_events"], "A wiki page is added, edited or removed", ["author"]],
  ["milestone_created", "milestone", ["milestone_events"], "A milestone is created", [], (p) => p.action === "create"],
  ["milestone_closed", "milestone", ["milestone_events"], "A milestone is closed", [], (p) => p.action === "close"],
  ["milestone_event", "milestone", ["milestone_events"], "A milestone is created, closed, reopened or removed", []],
  ["feature_flag_changed", "feature_flag", ["feature_flag_events"], "A feature flag is turned on or off", []],
  ["emoji_reaction_added", "emoji", ["emoji_events"], "Someone reacts with an emoji to an issue, merge request, comment or snippet", ["author"], (p) => p.event_type === "award"],
  ["emoji_reaction_removed", "emoji", ["emoji_events"], "Someone takes back an emoji reaction", ["author"], (p) => p.event_type === "revoke"],
  ["access_token_expiring", "access_token", ["resource_access_token_events"], "One of the project's access tokens is about to expire", []],
];

// what each of GitLab's events carries besides project and user
const CARRIES: Record<string, string[]> = {
  push: ["ref", "before", "after", "checkout_sha", "user_username", "commits", "total_commits_count"],
  tag_push: ["ref", "before", "after", "user_username", "commits"],
  issue: ["object_attributes", "labels", "changes", "assignees"],
  note: ["object_attributes", "issue", "merge_request", "commit", "snippet"],
  merge_request: ["object_attributes", "labels", "changes", "assignees", "reviewers"],
  pipeline: ["object_attributes", "merge_request", "commit", "builds"],
  build: ["ref", "build_id", "build_name", "build_stage", "build_status", "build_failure_reason", "pipeline_id", "commit"],
  deployment: ["status", "deployment_id", "environment", "deployable_url", "short_sha", "ref"],
  release: ["action", "name", "tag", "description", "released_at", "assets", "commit"],
  wiki_page: ["object_attributes", "wiki"],
  milestone: ["action", "object_attributes"],
  feature_flag: ["object_attributes"],
  emoji: ["event_type", "object_attributes", "issue", "merge_request", "note"],
  access_token: ["event_name", "object_attributes"],
};

const PROJECT: ActionDetail["input"][number] = {
  name: "project",
  type: "string",
  required: true,
  description: "The project: its path like my-group/my-project, or its number",
};

export const events: Record<string, string> = Object.fromEntries(ROWS.map(([name, kind]) => [name, kind]));

export const triggers: Record<
  string,
  {
    description: string;
    config: ActionDetail["input"];
    output: ActionDetail["input"];
  }
> = Object.fromEntries(
  ROWS.map(([name, kind, , description, settings]) => [
    name,
    {
      description: `${description}.`,
      config: [
        PROJECT,
        ...settings.map((s) =>
          s === "path"
            ? PATH
            : s === "label"
              ? LABEL
              : {
                  name: s,
                  type: FILTERS[s]!.type,
                  required: false,
                  description: FILTERS[s]!.description,
                },
        ),
      ],
      output: [...CARRIES[kind]!, "project", "user"].map((n) => ({
        name: n,
        type: "any",
        required: false,
        description: `GitLab's ${n}`,
      })),
    },
  ]),
);

// the triggers (issue_created) one of GitLab's events starts
export const triggersFor = (p: Payload) => ROWS.filter(([, kind, , , , test]) => kind === p.object_kind && (!test || test(p))).map(([name]) => name);

// whether this automation's settings want the event
export function wanted(config: unknown, p: unknown) {
  const c = (config ?? {}) as Payload;
  const e = p as Payload;
  for (const [n, f] of Object.entries(FILTERS)) if (c[n] !== undefined && String(f.read(e)) !== String(c[n])) return false;
  if (c.label && !labels(e).includes(c.label)) return false;
  return !c.path || changed(e).some((f) => inPath(f, c.path));
}

// What an automation sees: the event without avatars and API links, so it fits.
export const eventData = (v: any): any =>
  Array.isArray(v)
    ? v.map(eventData)
    : v && typeof v === "object"
      ? Object.fromEntries(
          Object.entries(v)
            .filter(([k]) => !/^avatar_url$|_ssh_url$|^ssh_url$|^git_ssh_url$|^git_http_url$|^http_url$|_html$/.test(k))
            .map(([k, x]) => [k, eventData(x)]),
        )
      : v;

// Each connection's webhook secrets, worked out rather than stored: a signing token (GitLab 19+) and the older plain
// token, sent together so a GitLab server of any age can be checked.
const derive = (connection: string) => {
  const key = process.env.ENCRYPTION_KEY;
  if (!key) throw new Error("ENCRYPTION_KEY isn't set");
  return createHmac("sha256", key).update(`gitlab-webhook:${connection}`).digest();
};
export const signingToken = (connection: string) => `whsec_${derive(connection).toString("base64")}`;
export const plainToken = (connection: string) => derive(connection).toString("hex");

export const watchId = (connection: string, project: number) => `gitlab:${connection}:${project}`;
const hookUrl = (connection: string, project: number) => `${process.env.WEBHOOK_URL}/webhooks/app/gitlab/${connection}/${project}`;
const ALL_SWITCHES = [...new Set(ROWS.flatMap(([, , s]) => s))];
const send = (method: string, path: string, fields: string[] = []): Send => ({
  method,
  path: `/api/v4${path}`,
  query: method === "GET" ? ["per_page"] : [],
  headers: [],
  ...(fields.length && {
    body: {
      kind: "fields" as const,
      fields: fields.map((f): [string, string] => [f, f]),
    },
  }),
});
type Hook = { id: number; url: string } & Record<string, unknown>;
const findHook = async (key: string, url: string, project: number) =>
  (
    (await call(api, key, send("GET", "/projects/{id}/hooks"), {
      id: project,
      per_page: 100,
    })) as Hook[]
  ).find((h) => h.url === url);

// Make sure this connection's webhook on the project exists and carries the event. Answers the id automations are stored under.
export async function watch(key: string, connection: string, event: string, config: unknown) {
  if (!process.env.WEBHOOK_URL) throw new AppsError("this server can't receive GitLab's events (WEBHOOK_URL isn't set)");
  const c = (config ?? {}) as Payload;
  if ((typeof c.project !== "string" && typeof c.project !== "number") || String(c.project).trim() === "")
    throw new AppsError("config needs project: the project to watch, like my-group/my-project");
  const switches = ROWS.find(([, kind]) => kind === event)![2];
  try {
    const { id } = (await call(api, key, send("GET", "/projects/{id}"), {
      id: String(c.project).trim(),
    })) as { id: number };
    const url = hookUrl(connection, id);
    const found = await findHook(key, url, id);
    const on = Object.fromEntries(switches.map((s) => [s, true]));
    if (found && switches.every((s) => found[s] === true)) return watchId(connection, id);
    // a new webhook starts with every switch off but the ones asked for (GitLab turns push on by default)
    const body = found
      ? { ...on, url }
      : {
          ...Object.fromEntries(ALL_SWITCHES.map((s) => [s, false])),
          ...on,
          url,
          name: "Emplio",
          description: "Starts Emplio's automations",
          enable_ssl_verification: true,
          token: plainToken(connection),
          signing_token: signingToken(connection),
        };
    const fields = Object.keys(body);
    if (found) await call(api, key, send("PUT", "/projects/{id}/hooks/{hook_id}", fields), { id, hook_id: found.id, ...body });
    else {
      try {
        await call(api, key, send("POST", "/projects/{id}/hooks", fields), {
          id,
          ...body,
        });
      } catch (error) {
        // a GitLab older than 19 doesn't know signing tokens: the plain token alone
        if (!(error instanceof AppsError) || !/signing_token/.test(error.message)) throw error;
        await call(
          api,
          key,
          send(
            "POST",
            "/projects/{id}/hooks",
            fields.filter((f) => f !== "signing_token"),
          ),
          { id, ...body },
        );
      }
    }
    return watchId(connection, id);
  } catch (error) {
    if (!(error instanceof AppsError)) throw error;
    throw new AppsError(`can't watch ${c.project}: the connected GitLab account needs the Maintainer or Owner role on it, and a token needs the api scope (${error.message})`);
  }
}

// The last automation on this project is gone: take the webhook off it. Other events it still carries go with it.
export async function unwatch(key: string, id: string) {
  const [, connection = "", project = ""] = id.split(":");
  const found = await findHook(key, hookUrl(connection, Number(project)), Number(project));
  if (found)
    await call(api, key, send("DELETE", "/projects/{id}/hooks/{hook_id}"), {
      id: Number(project),
      hook_id: found.id,
    });
}

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
// GitLab 19+ signs the way Standard Webhooks does: base64 HMAC of "<id>.<timestamp>.<body>", "v1,"-prefixed, space-separated.
// ponytail: the same check as automations.ts signatureOk, copied because importing it from here makes a cycle
const signed = (token: string, id: string, timestamp: string, body: string, header: string) => {
  if (!id || !timestamp || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const want = `v1,${createHmac("sha256", Buffer.from(token.slice(6), "base64")).update(`${id}.${timestamp}.${body}`).digest("base64")}`;
  return header.split(" ").some((s) => same(s, want));
};
const header = (d: Delivery, name: string) => String([d.headers[name]].flat()[0] ?? "");

// A delivery to /webhooks/app/gitlab/<connection>/<project>: signed (GitLab 19+), or with the plain token on older servers.
export async function receive(d: Delivery): Promise<{ events(): Promise<WebhookEvent[]> } | null> {
  const signature = header(d, "webhook-signature");
  const ok = signature
    ? signed(signingToken(d.connection), header(d, "webhook-id"), header(d, "webhook-timestamp"), d.body, signature)
    : same(header(d, "x-gitlab-token"), plainToken(d.connection));
  if (!ok) return null;
  const p = JSON.parse(d.body) as Payload;
  const id = header(d, "webhook-id") || header(d, "idempotency-key") || header(d, "x-gitlab-event-uuid") || undefined;
  return {
    events: async () => [{ id, triggers: triggersFor(p), data: eventData(p) }],
  };
}
