import { expect, test } from "bun:test";
import { closeness } from "./closest";

const order = (typed: string, names: [name: string, about?: string][]) =>
  names
    .map(([name, about]) => ({ name, s: closeness(typed, name, about) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .map((x) => x.name);

test("the closest name comes first: itself, then starting with it, then a word in it, then only about it", () => {
  expect(order("team", [["Add people", "team invite"], ["Meet the team"], ["Team lunch"], ["Team"], ["Files"]])).toEqual(["Team", "Team lunch", "Meet the team", "Add people"]);
});

test("every word typed has to be there, in any order", () => {
  expect(order("acme invoice", [["Invoice for Acme"], ["Invoice for Globex"], ["Acme"]])).toEqual(["Invoice for Acme"]);
});

test("a slip in the spelling still finds it, below the real thing", () => {
  expect(order("clinet", [["Clients"], ["Files"]])).toEqual(["Clients"]);
  expect(order("report", [["Import"], ["Monthly report"]])).toEqual(["Monthly report"]);
});

test("nothing typed, or only marks, finds nothing", () => {
  expect(closeness("", "Team")).toBe(0);
  expect(closeness("  - ", "Team")).toBe(0);
});
