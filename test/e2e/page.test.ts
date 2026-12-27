import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright";
import { filter, rule } from "../helpers.ts";
import { type Harness, launch } from "./browser.ts";
import { startServer } from "./server.ts";

const PORT = 18420;
const APP = `http://app.test:${PORT}`;

let server: Awaited<ReturnType<typeof startServer>>;
let hush: Harness;
let page: Page;
let editor: Page;

const delay = rule(
  { type: "delay", ms: 600 },
  { name: "Slow", match: filter("/slow"), sites: ["app.test"] },
);
const mock = rule(
  {
    type: "mock",
    status: 503,
    contentType: "application/json",
    body: '{"mocked":true}',
  },
  { name: "Fake", match: filter("/fake"), sites: ["app.test"] },
);

const isWrapped = () =>
  page.evaluate(() => !window.fetch.toString().includes("[native code]"));

before(async () => {
  server = await startServer(PORT);
  hush = await launch();
  page = await hush.context.newPage();
  editor = await hush.context.newPage();
  await editor.goto(`${hush.extensionUrl}editor.html`);
});
after(async () => {
  await hush?.close();
  await server?.close();
});

test("without page access no code runs in pages and the rules say why", async () => {
  const status = await hush.use(delay, mock);
  assert.equal(status.active, 0);
  assert.match(status.problems[delay.id] ?? "", /page access/);
  await page.goto(`${APP}/`);
  assert.equal(await isWrapped(), false);
  assert.equal(
    await hush.worker.evaluate(() => typeof chrome.scripting),
    "undefined",
  );
});

test("page access is granted from the Privacy tab", async () => {
  await editor.click("#tab-privacy");
  await editor.locator('label:has(input[aria-label="Page access"])').click();
  await editor.getByText("On. Delay and mock rules run").waitFor();
  assert.equal((await hush.use(delay, mock)).active, 2);
  await page.goto(`${APP}/`);
  assert.equal(await isWrapped(), true);
});

test("other sites are left alone", async () => {
  await page.goto(`http://other.test:${PORT}/`);
  assert.equal(await isWrapped(), false);
  await page.goto(`${APP}/`);
});

test("fetch is delayed and still reaches the server", async () => {
  const elapsed = await page.evaluate(async () => {
    const start = performance.now();
    await fetch("/slow/echo");
    return performance.now() - start;
  });
  assert.ok(elapsed >= 590, `took ${elapsed} ms`);
  assert.equal(server.seen.at(-1)?.path, "/slow/echo");
});

test("a delayed fetch can be aborted before it is sent", async () => {
  server.seen.length = 0;
  const name = await page.evaluate(async () => {
    const abort = new AbortController();
    setTimeout(() => abort.abort(), 50);
    return fetch("/slow/echo", { signal: abort.signal }).catch(
      (error) => error.name,
    );
  });
  assert.equal(name, "AbortError");
  await page.waitForTimeout(700);
  assert.deepEqual(server.seen, []);
});

test("fetch is answered by a mock without contacting the server", async () => {
  server.seen.length = 0;
  const result = await page.evaluate(async () => {
    const response = await fetch(new URL("/fake/1", location.href));
    return [
      response.status,
      response.url,
      response.headers.get("content-type"),
      await response.json(),
    ];
  });
  assert.deepEqual(result, [
    503,
    `${APP}/fake/1`,
    "application/json",
    { mocked: true },
  ]);
  assert.deepEqual(server.seen, []);
});

test("rules apply to calls made while the page is still loading", async () => {
  await page.route(`${APP}/early`, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<script>window.early = fetch('/fake/2').then((r) => r.status)</script>",
    }),
  );
  await page.goto(`${APP}/early`);
  assert.equal(await page.evaluate(() => Reflect.get(window, "early")), 503);
  await page.goto(`${APP}/`);
});

const xhr = (url: string, options: { type?: string; abortAfter?: number }) =>
  page.evaluate(
    ([target, { type, abortAfter }]) =>
      new Promise<unknown[]>((resolve) => {
        const request = new XMLHttpRequest();
        const events: string[] = [];
        const start = performance.now();
        for (const name of ["load", "error", "abort", "loadend"]) {
          request.addEventListener(name, () => events.push(name));
        }
        request.onloadend = () =>
          setTimeout(() =>
            resolve([
              request.status,
              request.response,
              request.getResponseHeader("Content-Type"),
              events.join(),
              Math.round(performance.now() - start),
            ]),
          );
        request.open("GET", target);
        request.responseType = (type ?? "") as XMLHttpRequestResponseType;
        request.send();
        if (abortAfter !== undefined) {
          setTimeout(() => request.abort(), abortAfter);
        }
      }),
    [url, options] as const,
  );

test("XMLHttpRequest is mocked, delayed, aborted and otherwise untouched", async () => {
  server.seen.length = 0;
  const mocked = await xhr("/fake/3", { type: "json" });
  assert.deepEqual(mocked.slice(0, 4), [
    503,
    { mocked: true },
    "application/json",
    "load,loadend",
  ]);
  assert.deepEqual(server.seen, []);

  const slow = await xhr("/slow/echo", {});
  assert.equal(slow[0], 200);
  assert.ok(Number(slow[4]) >= 590);

  server.seen.length = 0;
  const aborted = await xhr("/slow/echo", { abortAfter: 50 });
  assert.equal(aborted[3], "abort,loadend");
  await page.waitForTimeout(700);
  assert.deepEqual(server.seen, []);

  const plain = await xhr("/echo", {});
  assert.equal(plain[0], 200);
  assert.equal(plain[3], "load,loadend");
});

test("delays and mocks appear in the log, forged entries do not", async () => {
  await hush.clearLog();
  await page.evaluate(async (id) => {
    await fetch("/fake/4");
    const forge = (detail: string) =>
      document.dispatchEvent(new CustomEvent("hushrule:hit", { detail }));
    forge(`${id}\nGET\nhttp://bank.test/not-matching`);
    forge("unknown\nGET\nhttp://app.test/fake");
  }, mock.id);
  const log = await hush.log();
  assert.deepEqual(
    log.map((e) => [e.ruleName, e.url, e.outcome]),
    [["Fake", `${APP}/fake/4`, "confirmed"]],
  );
});

test("turning page access off removes the wrapper from new pages", async () => {
  await editor.reload();
  await editor.click("#tab-privacy");
  await editor.locator('label:has(input[aria-label="Page access"])').click();
  await editor.getByText("Off. hushrule runs no code").waitFor();
  await page.goto(`${APP}/`);
  assert.equal(await isWrapped(), false);
});
