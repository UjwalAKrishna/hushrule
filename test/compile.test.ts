import assert from "node:assert/strict";
import { test } from "node:test";
import { compileRules, pagePatterns } from "../src/compile.ts";
import { filter, regex, rule, setHeader } from "./helpers.ts";

test("earlier rules get higher priority and disabled rules are left out", () => {
  const first = rule({ type: "block" }, { match: filter("a") });
  const off = rule({ type: "block" }, { match: filter("b"), enabled: false });
  const last = rule(setHeader("X-A", "1"));
  const { rules, owners } = compileRules([first, off, last]);
  assert.deepEqual(owners, [first.id, last.id]);
  assert.deepEqual(
    rules.map(({ id, priority }) => [id, priority]),
    [
      [1, 2],
      [2, 1],
    ],
  );
});

test("a site-scoped rule covers navigations and what the pages load", () => {
  const { rules, owners } = compileRules([
    rule(setHeader("X-A", "1"), { sites: ["app.test"] }),
  ]);
  assert.equal(rules.length, 2);
  assert.equal(owners[0], owners[1]);
  assert.deepEqual(rules[0]?.condition.resourceTypes, ["main_frame"]);
  assert.deepEqual(rules[0]?.condition.requestDomains, ["app.test"]);
  assert.deepEqual(rules[1]?.condition.initiatorDomains, ["app.test"]);
  assert.ok(!rules[1]?.condition.resourceTypes?.includes("main_frame"));
});

test("an unscoped rule names main_frame, which browsers otherwise leave out", () => {
  const { rules } = compileRules([rule(setHeader("X-A", "1"))]);
  assert.equal(rules.length, 1);
  assert.ok(rules[0]?.condition.resourceTypes?.includes("main_frame"));
});

test("header changes are split by direction and removal has no value", () => {
  const { rules } = compileRules([
    rule({
      type: "headers",
      changes: [
        { target: "request", operation: "remove", name: "Cookie", value: "" },
        { target: "response", operation: "append", name: "Vary", value: "X" },
      ],
    }),
  ]);
  assert.deepEqual(rules[0]?.action, {
    type: "modifyHeaders",
    requestHeaders: [{ header: "Cookie", operation: "remove" }],
    responseHeaders: [{ header: "Vary", operation: "append", value: "X" }],
  });
});

test("redirects use a substitution only when the target has captures", () => {
  const match = regex("^https://a\\.test/(.*)$");
  const to = (target: string) =>
    compileRules([rule({ type: "redirect", to: target }, { match })]).rules[0]
      ?.action.redirect;
  assert.deepEqual(to("https://b.test/\\1"), {
    regexSubstitution: "https://b.test/\\1",
  });
  assert.deepEqual(to("https://b.test/"), { url: "https://b.test/" });
});

test("delay and mock rules never reach the network layer", () => {
  assert.deepEqual(compileRules([rule({ type: "delay", ms: 5 })]).rules, []);
});

test("page scripts are limited to the sites of the rules that need them", () => {
  const delay = (sites: string[]) => rule({ type: "delay", ms: 5 }, { sites });
  assert.deepEqual(pagePatterns([delay(["app.test"]), delay(["127.0.0.1"])]), [
    "*://*.app.test/*",
    "*://127.0.0.1/*",
    "*://app.test/*",
  ]);
  assert.deepEqual(pagePatterns([delay(["app.test"]), delay([])]), ["*://*/*"]);
});
