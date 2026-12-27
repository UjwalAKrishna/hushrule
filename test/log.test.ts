import assert from "node:assert/strict";
import { test } from "node:test";
import { attribute } from "../src/log.ts";
import { filter, rule, setHeader } from "./helpers.ts";

const request = {
  url: "https://api.test/v1",
  method: "GET",
  type: "xmlhttprequest",
  initiator: "https://app.test",
};
const header = rule(setHeader("X-A", "1"));
const block = rule({ type: "block" }, { match: filter("/v1") });
const redirect = rule(
  { type: "redirect", to: "http://localhost/v1" },
  { match: filter("/v1") },
);

test("a sent request is attributed to every matching header rule", () => {
  const entries = attribute([header, block], request, { kind: "sent" }, 5);
  assert.equal(entries.length, 1);
  assert.equal(entries[0]?.ruleId, header.id);
  assert.equal(entries[0]?.outcome, "matched");
  assert.equal(entries[0]?.site, "app.test");
});

test("a block is confirmed only by the browser's block error", () => {
  const failed = (error: string) =>
    attribute([header, block], request, { kind: "failed", error }, 5);
  assert.equal(failed("net::ERR_BLOCKED_BY_CLIENT")[0]?.outcome, "confirmed");
  assert.deepEqual(failed("net::ERR_CONNECTION_REFUSED"), []);
});

test("a server redirect is not credited to a rule", () => {
  const to = (url: string) =>
    attribute([redirect], request, { kind: "redirected", to: url }, 5);
  assert.equal(to("http://localhost/v1").length, 1);
  assert.deepEqual(to("https://api.test/v2"), []);
});

test("only the first block or redirect rule is credited", () => {
  const entries = attribute(
    [redirect, block],
    request,
    { kind: "failed", error: "net::ERR_BLOCKED_BY_CLIENT" },
    5,
  );
  assert.deepEqual(entries, []);
});
