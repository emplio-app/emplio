// The Connect page opens in a browser (the Mac/PC app's opens in whichever Emplio account that browser is signed in
// to): when it can't start a sign-in it says why on a page, never with the API's raw JSON.
import { afterEach, expect, spyOn, test } from "bun:test";
import Fastify from "fastify";
import * as auth from "../auth";
import { integrationRoutes } from "./index";

const B = { userId: crypto.randomUUID(), userName: "B", userEmail: "b@example.com", workspaceId: crypto.randomUUID(), workspaceName: "B", role: "owner" } as never;
const spies: { mockRestore(): void }[] = [];
afterEach(() => spies.splice(0).forEach((s) => s.mockRestore()));

async function open(url: string) {
  const app = Fastify();
  await integrationRoutes(app);
  return app.inject({ method: "GET", url });
}

test("reconnecting an account from another Emplio account: sign in to that one, or carry on as this one", async () => {
  spies.push(spyOn(auth, "contextOf").mockResolvedValue(B));
  const res = await open(`/connect/zoho_mail?popup=1&connection=${crypto.randomUUID()}`);
  expect(res.statusCode).toBe(200);
  expect(res.headers["content-type"]).toContain("text/html");
  expect(res.body).not.toContain('{"error"');
  // carrying on adds one here: the same link without the other account's connection
  expect(res.body).toContain('href="/connect/zoho_mail?popup=1">Continue as B (B)</a>');
  expect(res.body).toContain("Sign in with a different account");
});

test("any other reason it can't start: a page with a way back", async () => {
  spies.push(spyOn(auth, "contextOf").mockResolvedValue(B));
  const res = await open("/connect/no_such_app?popup=1");
  expect(res.headers["content-type"]).toContain("text/html");
  expect(res.body).toContain("Back to the chat");
});

test("a browser signed in to an account with no business yet gets a page, not JSON", async () => {
  spies.push(spyOn(auth, "contextOf").mockResolvedValue("No workspace"));
  const res = await open("/connect/zoho_mail?popup=1");
  expect(res.headers["content-type"]).toContain("text/html");
  expect(res.body).toContain("set up yet");
});

test("signed out: off to sign in", async () => {
  spies.push(spyOn(auth, "contextOf").mockResolvedValue("Not logged in"));
  const res = await open("/connect/zoho_mail?popup=1");
  expect(res.statusCode).toBe(302);
  expect(res.headers.location).toEndWith("/login");
});
