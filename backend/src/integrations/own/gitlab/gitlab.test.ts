import { afterEach, beforeAll, expect, test } from "bun:test";
import Fastify from "fastify";
import { createHmac } from "node:crypto";
import { automationRoutes } from "../../../automations";
import { pollOnce } from "../../polls";
import { AppFile, AppsError } from "../../types";
import { own } from "../index";
import { parseKey } from "./api";
import { gitlab } from "./index";
import { eventData, plainToken, receive, signingToken, triggersFor, unwatch, wanted, watchId } from "./triggers";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.GITLAB_CLIENT_ID;
  delete process.env.GITLAB_CLIENT_SECRET;
});
beforeAll(() => {
  process.env.ENCRYPTION_KEY ??= "test-key";
  process.env.WEBHOOK_URL = "https://api.test";
});
const oauthOn = () => {
  process.env.GITLAB_CLIENT_ID = "id";
  process.env.GITLAB_CLIENT_SECRET = "shh";
};
const BACK = "https://api.test/connections/abc/done?popup=1";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const login = { externalId: "c1", secret: "glpat-x" };

test("a pasted token is checked, and labelled with whose it is", async () => {
  const seen: { url: string; auth: string }[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => (seen.push({ url: String(url), auth: (init.headers as Record<string, string>).Authorization! }), json({ username: "sarah" }))) as typeof fetch;
  expect(await own.connectWithKey!("gitlab", " glpat-x ")).toEqual({ secret: "glpat-x", label: "sarah" });
  expect(seen[0]).toEqual({ url: "https://gitlab.com/api/v4/user", auth: "Bearer glpat-x" });
});

test("a bad token is refused", async () => {
  globalThis.fetch = (async () => json({ message: "401 Unauthorized" }, 401)) as unknown as typeof fetch;
  await expect(own.connectWithKey!("gitlab", "nope")).rejects.toBeInstanceOf(AppsError);
});

test("a business's own GitLab: its address then the token, and only one on the internet", async () => {
  expect(parseKey("https://git.northwind.com/ glpat-y")).toEqual({ host: "https://git.northwind.com", token: "glpat-y" });
  expect(parseKey("git.northwind.com glpat-y").host).toBe("https://git.northwind.com");
  expect(() => parseKey("http://git.northwind.com glpat-y")).toThrow(AppsError);
  expect(() => parseKey("https://u:p@git.northwind.com glpat-y")).toThrow(AppsError);
  await expect(own.connectWithKey!("gitlab", "https://127.0.0.1 glpat-y")).rejects.toThrow(/private or internal/);
  const urls: string[] = [];
  globalThis.fetch = (async (url: string) => (urls.push(String(url)), json([]))) as unknown as typeof fetch;
  await own.run("gitlab.list_projects", {}, { externalId: "c2", secret: "https://git.northwind.com glpat-y" }, "o");
  expect(urls[0]).toStartWith("https://git.northwind.com/api/v4/projects?");
});

test("sign-in is offered only with the OAuth app's settings", async () => {
  expect((await own.getApp("gitlab"))?.signIn).toBeUndefined();
  oauthOn();
  expect((await own.getApp("gitlab"))?.signIn).toBe(true);
});

test("a sign-in round trip: always asks, can't be forged, and keeps the refresh token", async () => {
  oauthOn();
  const { url } = await own.startSignIn("gitlab", "o", BACK);
  const sent = new URL(url);
  expect(sent.origin + sent.pathname).toBe("https://gitlab.com/oauth/authorize");
  expect(sent.searchParams.get("redirect_uri")).toBe("https://api.test/oauth/gitlab/callback");
  expect(sent.searchParams.get("prompt")).toBe("consent");
  expect(sent.searchParams.get("scope")).toBe("api read_user read_repository write_repository");
  const state = sent.searchParams.get("state")!;
  const [payload] = state.split(".");
  expect(own.readSignIn!("gitlab", `${payload}.forged`)).toBeNull();

  const forms: URLSearchParams[] = [];
  globalThis.fetch = (async (u: string, init: RequestInit) => {
    if (String(u).endsWith("/oauth/token")) return forms.push(new URLSearchParams(init.body as string)), json({ access_token: "gl_a", refresh_token: "gl_r", expires_in: 7200 });
    return json({ username: "sarah" });
  }) as typeof fetch;
  const done = (await own.finishSignIn!("gitlab", "code1", BACK)) as { secret: string; label: string; refreshToken: string; expiresAt: Date };
  expect([done.secret, done.label, done.refreshToken]).toEqual(["gl_a", "sarah", "gl_r"]);
  expect(done.expiresAt.getTime()).toBeGreaterThan(Date.now() + 7000_000);
  expect(Object.fromEntries(forms[0]!)).toEqual({ grant_type: "authorization_code", code: "code1", redirect_uri: "https://api.test/oauth/gitlab/callback", client_id: "id", client_secret: "shh" });
  const fresh = await gitlab.oauth!.refresh!("gl_r");
  expect(fresh).toEqual({ token: "gl_a", refreshToken: "gl_r", expiresIn: 7200 });
  expect(forms[1]!.get("grant_type")).toBe("refresh_token");
});

test("reads run unasked and writes ask; a secret value asks first", () => {
  const ro = (name: string) => gitlab.actions[name]!.readOnly;
  expect(ro("list_project_issues")).toBe(true);
  expect(ro("create_issue")).toBe(false);
  expect(ro("render_markdown_content")).toBe(true);
  expect(ro("list_project_variables")).toBe(false);
});

test("a file comes back as a file, named after it", async () => {
  globalThis.fetch = (async () => new Response("# Hello", { headers: { "content-type": "text/plain" } })) as unknown as typeof fetch;
  const got = await own.run("gitlab.get_raw_file_from_repository", { id: "acme/site", file_path: "docs/README.md" }, login, "o");
  expect(got).toBeInstanceOf(AppFile);
  expect((got as AppFile).name).toBe("README.md");
});

type Call = { url: string; method: string; body: any };
const stub = (hooks: unknown[]) => {
  const calls: Call[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), method: init.method ?? "GET", body: init.body ? JSON.parse(init.body as string) : undefined });
    if (String(url).endsWith("/projects/acme%2Fsite")) return json({ id: 42 });
    return json(init.method === "GET" || !init.method ? hooks : {});
  }) as typeof fetch;
  return calls;
};
const HOOK = "https://api.test/webhooks/app/gitlab/c1/42";

test("saving an automation puts one signed webhook on the project, with only the events it needs", async () => {
  const calls = stub([]);
  expect(await own.startPush!("gitlab.issue_created", login, { project: "acme/site" })).toBe(watchId("c1", 42));
  const post = calls.find((c) => c.method === "POST")!;
  expect(post.url).toBe("https://gitlab.com/api/v4/projects/42/hooks");
  expect(post.body).toMatchObject({ url: HOOK, issues_events: true, confidential_issues_events: true, push_events: false, token: plainToken("c1"), signing_token: signingToken("c1") });
});

test("the next trigger turns its events on in that webhook, and one it has needs no change", async () => {
  const hook = { id: 7, url: HOOK, issues_events: true, confidential_issues_events: true, push_events: false };
  const add = stub([hook]);
  await own.startPush!("gitlab.push_event", login, { project: "acme/site" });
  const put = add.find((c) => c.method === "PUT")!;
  expect(put.url).toEndWith("/projects/42/hooks/7");
  expect(put.body).toEqual({ push_events: true, url: HOOK });
  const none = stub([hook]);
  await own.startPush!("gitlab.issue_closed", login, { project: "acme/site" });
  expect(none.some((c) => c.method !== "GET")).toBe(false);
});

test("a project is required, and a refusal says what's needed", async () => {
  await expect(own.startPush!("gitlab.push_event", login, {})).rejects.toBeInstanceOf(AppsError);
  globalThis.fetch = (async () => json({ message: "403 Forbidden" }, 403)) as unknown as typeof fetch;
  await expect(own.startPush!("gitlab.push_event", login, { project: "acme/site" })).rejects.toThrow(/Maintainer or Owner/);
});

test("the last automation gone takes the webhook off", async () => {
  const calls = stub([{ id: 7, url: HOOK }]);
  await unwatch("glpat-x", watchId("c1", 42));
  expect(calls[1]).toMatchObject({ method: "DELETE", url: "https://gitlab.com/api/v4/projects/42/hooks/7" });
});

test("each event starts only the triggers it means", () => {
  expect(triggersFor({ object_kind: "issue", object_attributes: { action: "open" } })).toEqual(["issue_created", "issue_event"]);
  expect(triggersFor({ object_kind: "issue", object_attributes: { action: "close" } })).toEqual(["issue_closed", "issue_event"]);
  expect(triggersFor({ object_kind: "merge_request", object_attributes: { action: "merge" } })).toEqual(["merge_request_merged", "merge_request_event"]);
  expect(triggersFor({ object_kind: "note", object_attributes: { noteable_type: "MergeRequest" } })).toEqual(["merge_request_comment_created"]);
  expect(triggersFor({ object_kind: "push", before: "0000000000", after: "abc" })).toEqual(["push_event", "branch_created"]);
  expect(triggersFor({ object_kind: "pipeline", object_attributes: { status: "failed" } })).toEqual(["pipeline_status_changed", "pipeline_failed"]);
  expect(triggersFor({ object_kind: "build", build_status: "failed" })).toContain("job_failed");
  expect(triggersFor({ object_kind: "deployment", status: "success" })).toContain("deployment_succeeded");
  expect(triggersFor({ object_kind: "release", action: "create" })).toEqual(["release_created"]);
  expect(triggersFor({ object_kind: "something_new" })).toEqual([]);
});

test("an automation's settings narrow what runs it", () => {
  const push = { object_kind: "push", ref: "refs/heads/main", user_username: "sarah", commits: [{ added: ["src/a.ts"] }] };
  expect(wanted({ project: "acme/site" }, push)).toBe(true);
  expect(wanted({ branch: "main" }, push)).toBe(true);
  expect(wanted({ branch: "dev" }, push)).toBe(false);
  expect(wanted({ path: "src" }, push)).toBe(true);
  expect(wanted({ path: "sr" }, push)).toBe(false);
  expect(wanted({ author: "bob" }, push)).toBe(false);
  const mr = { object_kind: "merge_request", object_attributes: { iid: 5, target_branch: "main" }, labels: [{ title: "urgent" }] };
  expect(wanted({ merge_request_iid: 5, branch: "main", label: "urgent" }, mr)).toBe(true);
  expect(wanted({ label: "later" }, mr)).toBe(false);
  expect(wanted({ issue_iid: 3 }, { object_kind: "note", issue: { iid: 3 } })).toBe(true);
});

test("the event loses avatars and clone links", () => {
  expect(eventData({ user: { username: "sarah", avatar_url: "a" }, project: { git_ssh_url: "s", web_url: "w" } })).toEqual({ user: { username: "sarah" }, project: { web_url: "w" } });
});

test("what GitLab has no webhook for is polled", async () => {
  const first = await pollOnce("gitlab.todo_added", {}, null, async () => [{ id: 1 }]);
  expect(first.fresh).toEqual([]);
  const next = await pollOnce("gitlab.todo_added", {}, first.seen, async () => [{ id: 2 }, { id: 1 }]);
  expect(next.fresh).toEqual([{ todo: { id: 2 } }]);
});

test("every trigger has a description, and the project is asked for", async () => {
  const t = await own.getTrigger!("gitlab.push_event");
  expect(t?.input.map((i) => [i.name, i.required])).toEqual([["project", true], ["branch", false], ["path", false], ["author", false]]);
});

const deliver = (headers: Record<string, string>, body = JSON.stringify({ object_kind: "issue", object_attributes: { action: "open" } })) => receive({ body, headers, connection: "c1", rest: "42" });
const sign = (secret: string, id: string, ts: string, body: string) => `v1,${createHmac("sha256", Buffer.from(secret.slice(6), "base64")).update(`${id}.${ts}.${body}`).digest("base64")}`;

test("a delivery is taken only with GitLab's signature, or the plain token on an older GitLab", async () => {
  const body = JSON.stringify({ object_kind: "issue", object_attributes: { action: "open" } });
  const ts = String(Math.floor(Date.now() / 1000));
  const signed = await deliver({ "webhook-id": "w1", "webhook-timestamp": ts, "webhook-signature": sign(signingToken("c1"), "w1", ts, body) }, body);
  expect(await signed!.events()).toMatchObject([{ id: "w1", triggers: ["issue_created", "issue_event"] }]);
  expect(await deliver({ "webhook-id": "w1", "webhook-timestamp": ts, "webhook-signature": sign(signingToken("c2"), "w1", ts, body) }, body)).toBeNull();
  expect(await deliver({ "x-gitlab-token": plainToken("c1"), "idempotency-key": "k1" })).not.toBeNull();
  expect(await deliver({ "x-gitlab-token": plainToken("c2") })).toBeNull();
  expect(await deliver({})).toBeNull();
});

test("the webhook route refuses a delivery for a connection it doesn't know", async () => {
  const app = Fastify();
  await automationRoutes(app);
  const res = await app.inject({ method: "POST", url: "/webhooks/app/gitlab/nobody/42", headers: { "content-type": "application/json", "x-gitlab-token": plainToken("nobody") }, payload: "{}" });
  expect(res.statusCode).toBe(401);
  await app.close();
});
