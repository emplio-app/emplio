import { expect, test } from "bun:test";
import { APICallError } from "ai";
import { outOfCredit } from "./chat";

test("out of credit is told apart from other provider errors", () => {
  const api = (statusCode: number, responseBody: string) => new APICallError({ message: "x", url: "u", requestBodyValues: {}, statusCode, responseBody });
  expect(outOfCredit(api(402, "{}"))).toBe(true);
  expect(outOfCredit(new Error("This request requires more credits, or fewer max_tokens."))).toBe(true);
  expect(outOfCredit(new Error("The AI provider account is out of credit."))).toBe(true);
  expect(outOfCredit(api(429, "rate limited"))).toBe(false);
  expect(outOfCredit(new Error("context length exceeded"))).toBe(false);
});
