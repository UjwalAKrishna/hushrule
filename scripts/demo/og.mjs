// Renders assets/og-preview.png from og.html and a screenshot of the real editor. Run
// `npm run build` first.
import { copyFile, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launch } from "../../test/e2e/browser.ts";
import { filter, regex, rule, setHeader } from "../../test/helpers.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..", "..");
const hush = await launch({ scale: 1.5 });
await hush.use(
  rule(setHeader("Authorization", "Bearer dev-7f3a"), { name: "Dev token", sites: ["shop.test"] }),
  rule({ type: "redirect", to: "http://localhost:3000/\\1" }, { name: "Local bundle", match: regex("^https://cdn\\.shop\\.test/(.*)$") }),
  rule({ type: "block" }, { name: "No analytics", match: filter("||stats.test") }),
);
const editor = await hush.context.newPage();
await editor.setViewportSize({ width: 800, height: 540 });
await editor.emulateMedia({ colorScheme: "dark" });
await editor.goto(`${hush.extensionUrl}editor.html`);
await editor.locator("li.rule").first().waitFor();
const shot = await editor.screenshot();
const page = await hush.context.newPage();
await page.setViewportSize({ width: 1280, height: 640 });
await page.setContent(await readFile(path.join(here, "og.html"), "utf8"));
await page.evaluate(async ([logo, image]) => {
  document.getElementById("logo").src = `data:image/svg+xml;base64,${logo}`;
  document.getElementById("shot").src = `data:image/png;base64,${image}`;
  await Promise.all([...document.images].map((item) => item.decode()));
}, [await readFile(path.join(root, "static/icons/logo.svg"), "base64"), shot.toString("base64")]);
await page.screenshot({ path: path.join(root, "assets/og-preview.png"), scale: "css" });
await copyFile(path.join(root, "assets/og-preview.png"), path.join(root, "website/og-preview.png"));
await hush.close();
