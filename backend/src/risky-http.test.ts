import { expect, test } from "bun:test";
import { riskyHttp } from "./logins";

const KEY = ["-H", "Authorization: Bearer {{KEY}}"];
const post = (url: string, body = "{}") => riskyHttp(["-X", "POST", url, ...KEY, "-d", body]);

test("a call with a saved key asks when it sends, pays or deletes", () => {
  expect(post("https://slack.com/api/chat.postMessage")).toMatchObject({ host: "slack.com", grave: false });
  expect(riskyHttp(["https://api.telegram.org/bot{{TOKEN}}/sendMessage", "-d", "{}"])).toMatchObject({ grave: false });
  expect(post("https://api.stripe.com/v1/refunds")).toMatchObject({ grave: true });
  expect(riskyHttp(["-X", "DELETE", "https://api.example.com/contacts/4", ...KEY])).toMatchObject({ grave: true });
  expect(post("https://api.example.com/graphql", '{"query":"mutation { a }"}')).not.toBeNull();
});

test("reading, adding, and calls with no saved key don't", () => {
  expect(riskyHttp(["https://api.stripe.com/v1/refunds", ...KEY])).toBeNull();
  expect(post("https://api.example.com/contacts/search")).toBeNull();
  expect(post("https://api.example.com/v1/files")).toBeNull();
  expect(post("https://api.example.com/graphql", '{"query":"{ a }"}')).toBeNull();
  expect(riskyHttp(["-X", "POST", "https://api.example.com/send", "-d", "{}"])).toBeNull();
  // the card names the key, never shows it
  expect(JSON.stringify(post("https://api.telegram.org/bot{{TOKEN}}/sendMessage"))).toContain("{{TOKEN}}");
});
