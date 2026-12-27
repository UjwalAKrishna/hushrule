import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import type { Page } from "playwright";
import { filter, regex, rule, setHeader, stateWith } from "../helpers.ts";
import { type Harness, launch } from "./browser.ts";
import { startServer } from "./server.ts";

const PORT = 18410;
const APP = `http://app.test:${PORT}`;
const API = `http://api.test:${PORT}`;

let server: Awaited<ReturnType<typeof startServer>>;
let hush: Harness;
let page: Page;

before(async () => {
  server = await startServer(PORT);
  hush = await launch();
  page = await hush.context.newPage();
});
after(async () => {
  await hush?.close();
  await server?.close();
});
beforeEach(async () => {
  await hush.use();
  await page.goto(`${APP}/`);
  await hush.clearLog();
  server.seen.length = 0;
});

/** Runs fetch in the page and returns what the page can see. */
const fetchIn = (url: string) =>
  page.evaluate(async (target) => {
    try {
      const response = await fetch(target);
      return {
        ok: true,
        url: response.url,
        header: response.headers.get("x-server"),
        body: await response.text(),
      };
    } catch (error) {
      return { ok: false, url: "", header: null, body: String(error) };
    }
  }, url);

test("request headers are set and removed on the wire", async () => {
  await hush.use(
    rule({
      type: "headers",
      changes: [
        { target: "request", operation: "set", name: "X-Token", value: "abc" },
        {
          target: "request",
          operation: "remove",
          name: "Accept-Language",
          value: "",
        },
      ],
    }),
  );
  await fetchIn(`${API}/echo`);
  const headers = server.seen.at(-1)?.headers;
  assert.equal(headers?.["x-token"], "abc");
  assert.equal(headers?.["accept-language"], undefined);
});

test("header rules reach page navigations", async () => {
  await hush.use(rule(setHeader("X-Page", "changed")));
  await page.goto(`${APP}/home`);
  assert.equal(await page.textContent("h1"), "changed");
});

test("response headers are changed before the page sees them", async () => {
  await hush.use(rule(setHeader("X-Server", "replaced", "response")));
  assert.equal((await fetchIn(`${API}/echo`)).header, "replaced");
});

test("the first of two rules for the same header wins", async () => {
  await hush.use(
    rule(setHeader("X-T", "first")),
    rule(setHeader("X-T", "second")),
  );
  await fetchIn(`${API}/echo`);
  assert.equal(server.seen.at(-1)?.headers["x-t"], "first");
});

test("site scope limits a rule to pages of that site", async () => {
  await hush.use(rule(setHeader("X-Scoped", "1"), { sites: ["app.test"] }));
  await fetchIn(`${API}/echo`);
  assert.equal(server.seen.at(-1)?.headers["x-scoped"], "1");
  await page.goto(`http://sub.app.test:${PORT}/`);
  assert.equal(server.seen.at(-1)?.headers["x-scoped"], "1");
  await page.goto(`http://other.test:${PORT}/`);
  assert.equal(server.seen.at(-1)?.headers["x-scoped"], undefined);
  await fetchIn(`${APP}/echo`);
  assert.equal(server.seen.at(-1)?.headers["x-scoped"], undefined);
});

test("redirect to a fixed URL and with captures", async () => {
  await hush.use(
    rule(
      { type: "redirect", to: `${APP}/local/\\1` },
      { match: regex("^http://cdn\\.test:18410/(.*)$") },
    ),
    rule(
      { type: "redirect", to: `${APP}/echo` },
      { match: filter("||api.test^") },
    ),
  );
  await page.addScriptTag({ url: `http://cdn.test:${PORT}/v2/lib.js` });
  assert.equal(
    await page.evaluate(() => Reflect.get(window, "loadedFrom")),
    "/local/v2/lib.js",
  );
  assert.equal((await fetchIn(`${API}/x`)).url, `${APP}/echo`);
  assert.ok(server.seen.every((item) => item.host === `app.test:${PORT}`));
});

test("a blocked request never reaches the server", async () => {
  await hush.use(
    rule({ type: "block" }, { match: filter(`||api.test:${PORT}/ads`) }),
  );
  assert.equal((await fetchIn(`${API}/ads/echo`)).ok, false);
  assert.equal((await fetchIn(`${API}/echo`)).ok, true);
  assert.deepEqual(
    server.seen.map((item) => item.path),
    ["/echo"],
  );
});

test("resource types limit a rule", async () => {
  await hush.use(
    rule(
      { type: "block" },
      { match: filter("||api.test^"), resourceTypes: ["script"] },
    ),
  );
  assert.equal((await fetchIn(`${API}/a.js`)).ok, true);
  await assert.rejects(page.addScriptTag({ url: `${API}/a.js` }));
});

test("the log names the rule for each request", async () => {
  const headers = rule(setHeader("X-A", "1"), {
    name: "Add header",
    match: filter(`||api.test:${PORT}/echo`),
  });
  const block = rule(
    { type: "block" },
    { name: "Stop ads", match: filter("/ads") },
  );
  const redirect = rule(
    { type: "redirect", to: `${APP}/echo` },
    { name: "Go local", match: filter("/remote") },
  );
  await hush.use(headers, block, redirect);
  await fetchIn(`${API}/echo`);
  await fetchIn(`${API}/ads`);
  await fetchIn(`${API}/remote`);
  // A redirect by the server and a request no rule matches leave no entry.
  await fetchIn(`${APP}/hop`);
  const log = await hush.log();
  assert.deepEqual(
    log.map((e) => [e.ruleName, e.url, e.site, e.outcome]),
    [
      ["Go local", `${API}/remote`, "app.test", "confirmed"],
      ["Stop ads", `${API}/ads`, "app.test", "confirmed"],
      ["Add header", `${API}/echo`, "app.test", "matched"],
    ],
  );
});

test("switching the log off clears it and stops recording", async () => {
  const state = stateWith(rule(setHeader("X-A", "1")));
  await hush.saveState(state);
  await fetchIn(`${API}/echo`);
  assert.equal((await hush.log()).length, 1);
  await hush.saveState({ ...state, logging: false });
  await fetchIn(`${API}/echo`);
  assert.deepEqual(await hush.log(), []);
});

test("pause, profile switch and badge", async () => {
  const badge = () =>
    hush.worker.evaluate(async () => [
      await chrome.action.getBadgeText({}),
      await chrome.action.getTitle({}),
    ]);
  const state = stateWith(
    rule(setHeader("X-A", "1")),
    rule({ type: "block" }, { match: filter("never") }),
    rule({ type: "block" }, { match: filter("off"), enabled: false }),
  );
  await hush.saveState(state);
  assert.deepEqual(await badge(), [
    "2",
    'hushrule: 2 rules active in "Default"',
  ]);

  await hush.saveState({ ...state, paused: true });
  assert.deepEqual(await badge(), ["off", "hushrule: paused"]);
  await fetchIn(`${API}/echo`);
  assert.equal(server.seen.at(-1)?.headers["x-a"], undefined);

  const second = {
    id: "second",
    name: "Other",
    rules: [rule(setHeader("X-A", "2"))],
  };
  await hush.saveState({
    ...state,
    profiles: [...state.profiles, second],
    activeProfileId: "second",
  });
  assert.equal((await badge())[0], "1");
  await fetchIn(`${API}/echo`);
  assert.equal(server.seen.at(-1)?.headers["x-a"], "2");
});

test("the fragment of a navigation counts, in the rule and in the log", async () => {
  await hush.use(
    rule(setHeader("X-Page", "changed"), { match: filter("part") }),
  );
  await page.goto(`${APP}/frag#part`);
  assert.equal(server.seen.at(-1)?.headers["x-page"], "changed");
  assert.equal((await hush.log())[0]?.url, `${APP}/frag#part`);
});

test("a pattern the browser rejects is reported and the others still work", async () => {
  const lookahead = rule({ type: "block" }, { match: regex("a(?=b)") });
  const status = await hush.use(lookahead, rule(setHeader("X-A", "1")));
  assert.match(status.problems[lookahead.id] ?? "", /RE2/);
  assert.equal(status.active, 1);
  await fetchIn(`${API}/echo`);
  assert.equal(server.seen.at(-1)?.headers["x-a"], "1");
});

test("invalid data is refused and the saved rules stay", async () => {
  const state = stateWith(rule(setHeader("X-A", "1")));
  await hush.saveState(state);
  const bad = stateWith(rule(setHeader("Bad Name", "1")));
  await assert.rejects(hush.saveState(bad), /not a valid header name/);
  await fetchIn(`${API}/echo`);
  assert.equal(server.seen.at(-1)?.headers["x-a"], "1");
});
