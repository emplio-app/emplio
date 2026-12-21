import { beforeEach, expect, test } from "bun:test";

const went = [];
let press;
globalThis.addEventListener = (_type, fn) => (press = fn);
globalThis.document = { activeElement: null };
globalThis.history = { back: () => went.push("back"), forward: () => went.push("forward") };
require("./history-keys.cjs");

const platform = (p) => Object.defineProperty(process, "platform", { value: p });
const key = (over) => {
  const e = { key: "ArrowLeft", altKey: false, metaKey: false, ctrlKey: false, shiftKey: false, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...over };
  press(e);
  return e;
};
const real = process.platform;
beforeEach(() => ((went.length = 0), (document.activeElement = null), platform(real)));

test("Windows and Linux: Alt+Left goes back, Alt+Right goes forward", () => {
  for (const p of ["win32", "linux"]) {
    platform(p);
    key({ altKey: true });
    key({ altKey: true, key: "ArrowRight" });
  }
  expect(went).toEqual(["back", "forward", "back", "forward"]);
});

test("Mac: Cmd+Left goes back, Cmd+Right goes forward; Alt and Ctrl do nothing", () => {
  platform("darwin");
  key({ metaKey: true });
  key({ metaKey: true, key: "ArrowRight" });
  key({ altKey: true });
  key({ ctrlKey: true });
  expect(went).toEqual(["back", "forward"]);
});

test("Windows: Ctrl+Left and Cmd+Left do nothing; Alt+Left works in a text box too", () => {
  platform("win32");
  key({ ctrlKey: true });
  key({ metaKey: true });
  expect(went).toEqual([]);
  document.activeElement = { tagName: "TEXTAREA" };
  key({ altKey: true });
  expect(went).toEqual(["back"]);
});

test("Mac: Shift, other keys, a text box and a page that used the key do nothing", () => {
  platform("darwin");
  key({ metaKey: true, shiftKey: true });
  key({ metaKey: true, key: "ArrowUp" });
  key({ metaKey: true, defaultPrevented: true });
  for (const el of [{ tagName: "INPUT" }, { tagName: "TEXTAREA" }, { tagName: "DIV", isContentEditable: true }]) {
    document.activeElement = el;
    key({ metaKey: true });
  }
  expect(went).toEqual([]);
  document.activeElement = { tagName: "BODY" };
  key({ metaKey: true });
  expect(went).toEqual(["back"]);
});
