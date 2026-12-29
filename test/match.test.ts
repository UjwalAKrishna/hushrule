import assert from "node:assert/strict";
import { test } from "node:test";
import {
  filterToRegexSource,
  redirectTarget,
  ruleMatches,
  urlMatches,
} from "../src/match.ts";
import { filterToRegexSource as websiteCopy } from "../website/matcher.js";
import { filter, regex, rule } from "./helpers.ts";
import { FILTERS } from "./patterns.ts";

const request = (url: string, extra = {}) => ({
  url,
  method: "GET",
  type: "xmlhttprequest",
  initiator: undefined as string | undefined,
  ...extra,
});

test("an empty match accepts every URL", () => {
  assert.ok(urlMatches(filter(""), "https://a.test/"));
  assert.ok(urlMatches(regex(""), "https://a.test/"));
});

test("|| anchors to a host label and its subdomains", () => {
  const match = filter("||example.com^");
  assert.ok(urlMatches(match, "https://example.com/"));
  assert.ok(urlMatches(match, "https://a.b.example.com/x"));
  assert.ok(!urlMatches(match, "https://notexample.com/"));
  assert.ok(!urlMatches(match, "https://example.com.evil.test/"));
  assert.ok(!urlMatches(match, "https://a.test/?u=https://example.com/"));
});

test("^ matches a separator or the end, * any text, | the edges", () => {
  assert.ok(urlMatches(filter("q=1^"), "https://a.test/?q=1&r=2"));
  assert.ok(urlMatches(filter("q=1^"), "https://a.test/?q=1"));
  assert.ok(!urlMatches(filter("q=1^"), "https://a.test/?q=12"));
  assert.ok(urlMatches(filter("/a/*/c"), "https://a.test/a/b/c"));
  assert.ok(!urlMatches(filter(".js|"), "https://a.test/x.js?v=1"));
  assert.ok(urlMatches(filter("|https:"), "https://a.test/"));
});

test("special characters in a filter are literal and case is ignored", () => {
  assert.ok(!urlMatches(filter("a.c"), "https://x.test/abc"));
  assert.ok(urlMatches(filter("(1)[2]+"), "https://x.test/(1)[2]+"));
  assert.ok(urlMatches(filter("ABC"), "https://x.test/abc"));
  assert.doesNotThrow(() => new RegExp(filterToRegexSource("a\\b{2}?$")));
});

test("the fragment is part of the match, as in Chrome", () => {
  assert.ok(urlMatches(filter("secret"), "https://a.test/#secret"));
});

test("site scope uses the page for navigations and the initiator otherwise", () => {
  const scoped = rule({ type: "block" }, { sites: ["app.test"] });
  const main = { type: "main_frame", initiator: "https://other.test" };
  assert.ok(ruleMatches(scoped, request("https://www.app.test/", main)));
  assert.ok(!ruleMatches(scoped, request("https://other.test/", main)));
  assert.ok(
    ruleMatches(
      scoped,
      request("https://cdn.test/a.js", { initiator: "https://app.test" }),
    ),
  );
  assert.ok(
    !ruleMatches(
      scoped,
      request("https://app.test/a.js", { initiator: "https://other.test" }),
    ),
  );
  assert.ok(!ruleMatches(scoped, request("https://app.test/a.js")));
  assert.ok(
    !ruleMatches(
      scoped,
      request("https://a.test/", { initiator: "https://notapp.test" }),
    ),
  );
});

test("resource types limit the match", () => {
  const scripts = rule({ type: "block" }, { resourceTypes: ["script"] });
  assert.ok(
    ruleMatches(scripts, request("https://a.test/", { type: "script" })),
  );
  assert.ok(!ruleMatches(scripts, request("https://a.test/")));
});

test("redirect targets resolve captures and keep unmatched text", () => {
  const captured = rule(
    { type: "redirect", to: "http://localhost:3000/\\1" },
    { match: regex("^https://cdn\\.test/(.*)$") },
  );
  assert.equal(
    redirectTarget(captured, "https://cdn.test/a/b.js"),
    "http://localhost:3000/a/b.js",
  );
  const partial = rule(
    { type: "redirect", to: "https://b.test/\\1" },
    { match: regex("https://a\\.test/(v\\d)") },
  );
  assert.equal(
    redirectTarget(partial, "https://a.test/v1/items"),
    "https://b.test/v1/items",
  );
  const fixed = rule(
    { type: "redirect", to: "https://b.test/" },
    { match: regex("a\\.test") },
  );
  assert.equal(redirectTarget(fixed, "https://a.test/x"), "https://b.test/");
});

test("the matcher on the website is the one in the extension", () => {
  for (const pattern of FILTERS) {
    assert.equal(websiteCopy(pattern), filterToRegexSource(pattern));
  }
});
