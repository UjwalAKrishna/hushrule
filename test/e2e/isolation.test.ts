import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright";
import { rule, setHeader } from "../helpers.ts";
import { type Harness, launch } from "./browser.ts";
import { startServer } from "./server.ts";

const PORT = 18430;
const TARGET = `http://collector.test:${PORT}`;

let server: Awaited<ReturnType<typeof startServer>>;
let hush: Harness;

before(async () => {
  server = await startServer(PORT);
  hush = await launch();
});
after(async () => {
  await hush?.close();
  await server?.close();
});

/** Every one of these must be refused by the browser, whatever the code tries. */
const attempts = async (target: string) => {
  const outcome = (run: () => Promise<unknown>) =>
    run().then(
      () => "sent",
      () => "refused",
    );
  const viaElement = (tag: "img" | "script" | "iframe" | "link") =>
    new Promise<void>((resolve, reject) => {
      const element = document.createElement(tag);
      element.onload = () => resolve();
      element.onerror = () => reject(new Error("refused"));
      if (element instanceof HTMLLinkElement) {
        element.rel = "stylesheet";
        element.href = `${target}/link`;
      } else {
        element.src = `${target}/${tag}`;
      }
      document.body.append(element);
      setTimeout(() => reject(new Error("timed out")), 1000);
    });
  const result: Record<string, string> = {
    fetch: await outcome(() => fetch(`${target}/fetch`)),
    websocket: await outcome(
      () =>
        new Promise((resolve, reject) => {
          const socket = new WebSocket(`${target.replace("http", "ws")}/ws`);
          socket.onopen = resolve;
          socket.onerror = reject;
        }),
    ),
  };
  if (typeof document !== "undefined") {
    navigator.sendBeacon(`${target}/beacon`, "x");
    result.xhr = await outcome(
      () =>
        new Promise((resolve, reject) => {
          const request = new XMLHttpRequest();
          request.onload = resolve;
          request.onerror = reject;
          request.open("GET", `${target}/xhr`);
          request.send();
        }),
    );
    for (const tag of ["img", "script", "iframe", "link"] as const) {
      result[tag] = await outcome(() => viaElement(tag));
    }
  }
  return result;
};

test("the target is reachable from an ordinary page", async () => {
  const page = await hush.context.newPage();
  await page.goto(`http://app.test:${PORT}/`);
  await page.evaluate((url) => fetch(url), `${TARGET}/control`);
  assert.ok(server.seen.some((item) => item.path === "/control"));
  await page.close();
});

test("the background worker cannot send anything", async () => {
  server.seen.length = 0;
  const result = await hush.worker.evaluate(attempts, TARGET);
  assert.deepEqual(result, { fetch: "refused", websocket: "refused" });
  assert.deepEqual(server.seen, []);
});

for (const name of ["editor.html", "popup.html"]) {
  test(`${name} cannot send anything`, async () => {
    server.seen.length = 0;
    const page: Page = await hush.context.newPage();
    await page.goto(`${hush.extensionUrl}${name}`);
    const result = await page.evaluate(attempts, TARGET);
    const sent = Object.entries(result).filter(([, v]) => v === "sent");
    // An iframe fires load for the browser's own error page, so the server decides.
    assert.deepEqual(
      sent.filter(([tag]) => tag !== "iframe"),
      [],
    );
    await page.waitForTimeout(300);
    assert.deepEqual(server.seen, []);
    await page.close();
  });
}

test("a normal session makes no request from the extension", async () => {
  const requests: string[] = [];
  hush.context.on("request", (request) => requests.push(request.url()));
  await hush.use(rule(setHeader("X-A", "1")));
  const page = await hush.context.newPage();
  await page.goto(`${hush.extensionUrl}editor.html`);
  for (const tab of ["log", "transfer", "privacy", "rules"]) {
    await page.click(`#tab-${tab}`);
  }
  assert.ok(requests.length > 0);
  assert.deepEqual(
    requests.filter((url) => !url.startsWith(hush.extensionUrl)),
    [],
  );
});
