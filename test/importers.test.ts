import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { exportProfiles, importText } from "../src/importers.ts";
import { redirectTarget, urlMatches } from "../src/match.ts";
import { filter, regex, rule, setHeader } from "./helpers.ts";

const fixture = (name: string) =>
  readFileSync(new URL(`fixtures/${name}`, import.meta.url), "utf8");

test("export and import give the same rules with new ids", () => {
  const rules = [
    rule(setHeader("Authorization", "Bearer x"), { sites: ["app.test"] }),
    rule(
      { type: "redirect", to: "http://b.test/\\1" },
      { match: regex("a(.)") },
    ),
    rule({ type: "block" }, { match: filter("ads"), enabled: false }),
    rule({ type: "delay", ms: 300 }),
    rule({ type: "mock", status: 500, contentType: "text/plain", body: "no" }),
  ];
  const text = exportProfiles([{ id: "p", name: "Work", rules }]);
  assert.ok(!text.includes(rules[0]?.id ?? "?"));
  const { format, profiles, notes } = importText(text);
  assert.equal(format, "hushrule");
  assert.deepEqual(notes, []);
  assert.equal(profiles[0]?.name, "Work");
  const strip = (list: typeof rules) => list.map(({ id: _, ...rest }) => rest);
  assert.deepEqual(strip(profiles[0]?.rules ?? []), strip(rules));
  assert.notEqual(profiles[0]?.rules[0]?.id, rules[0]?.id);
});

test("unusable files are refused with a reason", () => {
  assert.throws(() => importText("{"), /not valid JSON/);
  assert.throws(() => importText("[]"), /not a hushrule, ModHeader or/);
  assert.throws(() => importText('{"log":{}}'), /not a hushrule/);
  assert.throws(
    () => importText('{"format":"hushrule","version":2,"profiles":[]}'),
    /format version 2/,
  );
  assert.throws(
    () =>
      importText(
        '{"format":"hushrule","version":1,"profiles":[{"name":"A","rules":[{"match":{"kind":"filter","value":"x"},"action":{"type":"redirect","to":"javascript:1"}}]}]}',
      ),
    /profile "A", rule 1/,
  );
});

test("ModHeader profiles", () => {
  const { format, profiles, notes } = importText(fixture("modheader.json"));
  assert.equal(format, "ModHeader");
  assert.deepEqual(
    profiles.map((p) => p.name),
    ["Staging", "Tab bound"],
  );
  const [redirect, auth, debug, cookie, cors] = profiles[0]?.rules ?? [];
  assert.equal(profiles[0]?.rules.length, 5);
  assert.ok(redirect);
  assert.equal(
    redirectTarget(redirect, "https://cdn.example.com/lib/a.js"),
    "http://localhost:8080/lib/a.js",
  );
  assert.deepEqual(auth?.match, regex(".*://staging\\.example\\.com/.*"));
  assert.deepEqual(auth?.resourceTypes, ["xmlhttprequest"]);
  assert.equal(debug?.enabled, false);
  assert.equal(
    cookie?.action.type === "headers" && cookie.action.changes[0]?.operation,
    "remove",
  );
  assert.equal(
    cors?.action.type === "headers" && cors.action.changes[0]?.target,
    "response",
  );
  assert.equal(profiles[1]?.rules[0]?.enabled, false);
  assert.ok(notes.some((note) => /Tab bound: tab filters/.test(note)));
  assert.ok(notes.some((note) => /cookieHeaders skipped/.test(note)));
});

test("Requestly rules", () => {
  const { format, profiles, notes } = importText(fixture("requestly.json"));
  assert.equal(format, "Requestly");
  assert.deepEqual(
    profiles.map((p) => [p.name, p.rules.length]),
    [
      ["Checkout", 2],
      ["Requestly", 6],
    ],
  );
  const byName = (name: string) => {
    const found = profiles
      .flatMap((p) => p.rules)
      .find((item) => item.name === name);
    assert.ok(found, name);
    return found;
  };
  const headers = byName("Auth headers");
  assert.deepEqual(headers.sites, ["shop.example.com"]);
  assert.ok(urlMatches(headers.match, "https://api.example.com/v1/cart"));
  assert.ok(!urlMatches(headers.match, "https://apiXexample.com/"));
  assert.deepEqual(
    headers.action.type === "headers" &&
      headers.action.changes.map((c) => [c.target, c.operation, c.name]),
    [
      ["request", "set", "Authorization"],
      ["response", "remove", "X-Frame-Options"],
    ],
  );
  assert.equal(
    redirectTarget(byName("Local bundle"), "https://cdn.example.com/x/app.js"),
    "http://localhost:3000/x/app.js",
  );
  assert.equal(byName("Block tracker").enabled, false);
  assert.ok(
    urlMatches(byName("Block tracker").match, "https://t.example.com:81/a"),
  );
  assert.ok(
    !urlMatches(byName("Block tracker").match, "https://a.t.example.com/"),
  );
  assert.deepEqual(byName("Slow search").action, { type: "delay", ms: 1500 });
  assert.deepEqual(byName("Empty cart").action, {
    type: "mock",
    status: 200,
    contentType: "application/json",
    body: '{"items":[]}',
  });
  assert.equal(byName("Only POST").enabled, false);
  for (const expected of [
    /Only POST: the filter "requestMethod"/,
    /Strip param: skipped, rule type "QueryParam"/,
    /Code response: skipped, only static/,
    /Mock file: skipped, redirects to "mock_or_file_picker"/,
  ]) {
    assert.ok(
      notes.some((note) => expected.test(note)),
      String(expected),
    );
  }
});
