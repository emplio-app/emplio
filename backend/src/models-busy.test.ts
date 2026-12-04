import { expect, test } from "bun:test";
import { APICallError } from "ai";
import { retryBusy } from "./models";

const busyError = () => new APICallError({ message: "rate-limited", url: "x", requestBodyValues: {}, statusCode: 429, isRetryable: true });
const mw = retryBusy([0, 0, 0, 0, 0]);
const run = (doGenerate: () => Promise<unknown>) => Promise.resolve(mw.wrapGenerate!({ doGenerate, params: {} } as never)).catch((e: unknown) => e);

test("busy host: retried after the waits, then gives up not retryable", async () => {
  let calls = 0;
  expect(await run(async () => (++calls < 4 ? Promise.reject(busyError()) : { done: true }))).toEqual({ done: true });
  expect(calls).toBe(4);
  calls = 0;
  const err = (await run(async () => (calls++, Promise.reject(busyError()))))as APICallError;
  expect(calls).toBe(6);
  expect(err.isRetryable).toBe(false);
  calls = 0;
  await run(async () => (calls++, Promise.reject(new Error("other"))));
  expect(calls).toBe(1);
});
