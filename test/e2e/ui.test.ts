import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Page } from "playwright";
import type { State } from "../../src/model.ts";
import { type Harness, launch } from "./browser.ts";
import { startServer } from "./server.ts";

const PORT = 18440;
const APP = `http://app.test:${PORT}`;

let server: Awaited<ReturnType<typeof startServer>>;
let hush: Harness;
let editor: Page;
let page: Page;
const errors: string[] = [];

const stored = async (): Promise<State> =>
  hush.worker.evaluate(
    async () => (await chrome.storage.local.get("state")).state as State,
  );

before(async () => {
  server = await startServer(PORT);
  hush = await launch();
  page = await hush.context.newPage();
  editor = await hush.context.newPage();
  editor.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  editor.on("pageerror", (error) => errors.push(String(error)));
  await editor.goto(`${hush.extensionUrl}editor.html`);
});
after(async () => {
  await hush?.close();
  await server?.close();
});

const rowFor = (name: string) => editor.locator("li.rule", { hasText: name });

test("a header rule made in the editor works on the next request", async () => {
  await editor
    .locator(".add-rules")
    .getByRole("button", { name: "Headers" })
    .click();
  await editor.getByLabel("Name", { exact: true }).fill("Dev token");
  await editor
    .getByLabel("Only on these sites")
    .fill("http://App.test:18440/x");
  await editor.getByLabel("Header name").fill("X-Dev");
  await editor.getByLabel("Header value").fill("yes");
  await editor.getByRole("button", { name: "Save rule" }).click();
  await rowFor("Dev token").waitFor();
  assert.equal(await editor.textContent("#count"), "1 active in Default");
  await page.goto(`${APP}/`);
  assert.equal(server.seen.at(-1)?.headers["x-dev"], "yes");
});

test("a mistake is explained and nothing is saved", async () => {
  await editor.getByRole("button", { name: "Redirect", exact: true }).click();
  await editor.getByLabel("URL match").fill("/a.js");
  await editor.getByLabel("Redirect to").fill("javascript:alert(1)");
  await editor.getByRole("button", { name: "Save rule" }).click();
  await editor.getByText("must be a full http or https URL").waitFor();
  assert.equal((await stored()).profiles[0]?.rules.length, 1);
  await editor.getByLabel("Redirect to").fill(`${APP}/b.js`);
  await editor.getByLabel("Name", { exact: true }).fill("Swap script");
  await editor.getByRole("button", { name: "Save rule" }).click();
  await rowFor("Swap script").waitFor();
});

test("rules can be reordered, edited, switched off and deleted", async () => {
  const names = async () =>
    (await stored()).profiles[0]?.rules.map((item) => item.name);
  await editor.getByRole("button", { name: "Move up: Swap script" }).click();
  await editor.waitForFunction(() =>
    document.querySelector("li.rule")?.textContent?.includes("Swap script"),
  );
  assert.deepEqual(await names(), ["Swap script", "Dev token"]);

  await editor.getByRole("button", { name: "Edit: Dev token" }).click();
  await editor.getByLabel("Header value").fill("edited");
  await editor.getByRole("button", { name: "Save rule" }).click();
  await rowFor("Dev token").getByText("edited").waitFor();
  await page.goto(`${APP}/`);
  assert.equal(server.seen.at(-1)?.headers["x-dev"], "edited");

  await rowFor("Dev token").locator("label.switch").click();
  await editor.getByText("1 active in Default").waitFor();
  await page.goto(`${APP}/`);
  assert.equal(server.seen.at(-1)?.headers["x-dev"], undefined);

  await editor.getByRole("button", { name: "Delete: Swap script" }).click();
  await rowFor("Swap script").waitFor({ state: "detached" });
  assert.deepEqual(await names(), ["Dev token"]);
});

test("the popup switches rules, profiles and the pause", async () => {
  const popup = await hush.context.newPage();
  await popup.goto(`${hush.extensionUrl}popup.html`);
  await popup.locator("#rules label.switch").click();
  await popup.getByText("1 active").waitFor();
  // The open editor follows.
  await editor.getByText("1 active in Default").waitFor();
  await popup.locator("#power label.switch").click();
  await popup.getByText("paused").waitFor();
  await editor.getByText("paused, no rule is in force").waitFor();
  await popup.locator("#power label.switch").click();
  await popup.getByText("1 active").waitFor();
  await popup.close();
});

test("the log tab shows the request", async () => {
  await editor.click("#tab-log");
  await page.goto(`${APP}/logged`);
  const row = editor.locator("tbody tr", { hasText: "/logged" });
  await row.waitFor();
  assert.match((await row.textContent()) ?? "", /Headers Dev token.*matched/);
});

test("importing previews first and does not activate anything", async () => {
  await editor.click("#tab-transfer");
  await editor
    .getByLabel("File to import")
    .setInputFiles(
      fileURLToPath(new URL("../fixtures/requestly.json", import.meta.url)),
    );
  const preview = editor.locator("#import-preview");
  await preview.getByText("Requestly file: 8 rules in 2 profiles").waitFor();
  await preview.getByText('rule type "QueryParam" is not supported').waitFor();
  assert.equal((await stored()).profiles.length, 1);
  await editor.getByRole("button", { name: "Add to my profiles" }).click();
  await editor.locator("nav").getByText("Checkout").waitFor();
  const state = await stored();
  assert.equal(state.profiles.length, 3);
  assert.equal(state.activeProfileId, state.profiles[0]?.id);
});

test("an exported file contains the rules and no ids", async () => {
  const [download] = await Promise.all([
    editor.waitForEvent("download"),
    editor.getByRole("button", { name: "Export all profiles" }).click(),
  ]);
  const data = JSON.parse(await readFile(await download.path(), "utf8"));
  assert.equal(data.format, "hushrule");
  assert.deepEqual(
    data.profiles.map((p: { name: string }) => p.name),
    ["Default", "Checkout", "Requestly"],
  );
  assert.equal(data.profiles[0].rules[0].id, undefined);
});

test("wrong files are refused with a message", async () => {
  await editor.getByLabel("JSON to import").fill("not json");
  await editor.getByRole("button", { name: "Read pasted JSON" }).click();
  await editor.getByText("this is not valid JSON").waitFor();
});

test("deleting a profile needs a second click", async () => {
  await editor.click("#tab-rules");
  await editor.locator("nav button", { hasText: "Checkout" }).click();
  await editor.getByText("in Checkout").waitFor();
  await editor.getByRole("button", { name: "Delete profile" }).click();
  await editor.getByRole("button", { name: "Delete 2 rules?" }).click();
  await editor
    .locator("nav button", { hasText: "Checkout" })
    .waitFor({ state: "detached" });
  assert.equal((await stored()).profiles.length, 2);
});

test("the editor logged no errors", () => {
  assert.deepEqual(errors, []);
});

test("rules and badge are back after a browser restart", async () => {
  const { activeProfileId } = await stored();
  hush = await hush.restart();
  assert.equal((await stored()).activeProfileId, activeProfileId);
  page = await hush.context.newPage();
  await page.goto(`${APP}/`);
  assert.equal(server.seen.at(-1)?.headers["x-dev"], "edited");
  assert.equal(
    await hush.worker.evaluate(() => chrome.action.getBadgeText({})),
    "1",
  );
});
