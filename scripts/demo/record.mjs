// Records the real extension next to a local page and writes assets/demo.mp4, assets/demo.gif and
// website/poster.jpg. Run `npm run build` first. Needs ffmpeg on PATH.
import { execFileSync } from "node:child_process";
import { copyFile, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launch } from "../../test/e2e/browser.ts";

const PORT = 18470;
const SCALE = 1.5;
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..", "..");
const work = await mkdtemp(path.join(tmpdir(), "hushrule-demo-"));
const ffmpeg = (...args) =>
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { cwd: work, stdio: "inherit" });

const server = createServer(async (request, response) => {
  const host = request.headers.host ?? "";
  response.setHeader("access-control-allow-origin", "*");
  response.setHeader("cache-control", "no-store");
  if (host.startsWith("api.")) {
    const signedIn = request.headers.authorization === "Bearer dev-7f3a";
    response.writeHead(signedIn ? 200 : 401, { "content-type": "application/json" });
    response.end(JSON.stringify(signedIn ? { items: 2, total: "48.00 EUR" } : {}));
  } else if (host.startsWith("stats.")) {
    response.writeHead(204).end();
  } else {
    response.setHeader("content-type", "text/html");
    response.end(await readFile(path.join(here, "shop.html")));
  }
});
await new Promise((resolve) => server.listen(PORT, "127.0.0.1", resolve));

const hush = await launch({ scale: SCALE });
const shop = await hush.context.newPage();
await shop.setViewportSize({ width: 440, height: 590 });
const editor = await hush.context.newPage();
await editor.setViewportSize({ width: 780, height: 590 });
await editor.emulateMedia({ colorScheme: "dark" });
await shop.goto(`http://shop.test:${PORT}/`);
await editor.goto(`${hush.extensionUrl}editor.html`);

// A pointer drawn for the recording only; it is not part of the extension.
await editor.evaluate(() => {
  const dot = document.createElement("div");
  dot.id = "demo-pointer";
  Object.assign(dot.style, {
    position: "fixed", left: "0", top: "0", width: "18px", height: "18px", margin: "-9px 0 0 -9px",
    borderRadius: "50%", background: "rgba(255,212,121,.75)", border: "2px solid #0b0a12",
    transform: "translate(700px,540px)", transition: "transform .35s ease-out", pointerEvents: "none", zIndex: "9",
  });
  document.body.append(dot);
});

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function click(locator) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  await editor.evaluate(([x, y]) => {
    document.getElementById("demo-pointer").style.transform = `translate(${x}px,${y}px)`;
  }, [box.x + box.width / 2, box.y + box.height / 2]);
  await wait(450);
  await locator.click();
  await wait(250);
}
async function type(label, text) {
  const input = editor.getByLabel(label, { exact: label === "Name" || label === "Status" });
  await click(input);
  await input.pressSequentially(text, { delay: 28 });
}
const button = (name) => editor.getByRole("button", { name, exact: true });
const addRule = (name) => editor.locator(".add-rules").getByRole("button", { name });

// Frames of both pages are taken together so that cause and effect stay in step.
const frames = [];
const captions = [];
const started = performance.now();
const now = () => (performance.now() - started) / 1000;
let running = true;
const capture = (async () => {
  while (running) {
    const at = now();
    const [left, right] = [
      await shop.screenshot({ type: "jpeg", quality: 95 }),
      await editor.screenshot({ type: "jpeg", quality: 95 }),
    ];
    const id = String(frames.length).padStart(4, "0");
    await writeFile(path.join(work, `l${id}.jpg`), left);
    await writeFile(path.join(work, `r${id}.jpg`), right);
    frames.push({ at, id });
  }
})();
const caption = (text) => captions.push({ at: now(), text });
async function reload() {
  await shop.reload();
  await wait(1900);
}

caption("Your app needs a token, and it reports every visit");
await wait(3000);
caption("Add a header, only for this site");
await click(addRule("Headers"));
await type("Name", "Dev token");
await type("Only on these sites", "shop.test");
await type("Header name", "Authorization");
await type("Header value", "Bearer dev-7f3a");
await click(button("Save rule"));
await reload();
caption("Block a request before it leaves");
await click(addRule("Block"));
await type("Name", "No analytics");
await type("URL match", "||stats.test");
await click(button("Save rule"));
await reload();
caption("Mocks need page access, which is off until you turn it on");
await click(editor.locator("#tab-privacy"));
await click(editor.locator('label:has(input[aria-label="Page access"])'));
await wait(1200);
caption("Mock a failure to see the error state");
await click(editor.locator("#tab-rules"));
await click(addRule("Mock"));
await type("Name", "Cart outage");
await type("URL match", "/cart");
await editor.getByLabel("Status", { exact: true }).fill("");
await type("Status", "503");
await click(button("Save rule"));
await reload();
caption("The log shows which rule touched which request");
await click(editor.locator("#tab-log"));
await wait(3200);
caption("hushrule's own pages have no network access");
await click(editor.locator("#tab-privacy"));
await editor.evaluate(() => {
  document.getElementById("demo-pointer").style.transform = "translate(80px,540px)";
  document.querySelectorAll("#panel .card")[1].scrollIntoView({ behavior: "smooth" });
});
await wait(4200);
const end = now();
running = false;
await capture;

const stage = await hush.context.newPage();
await stage.setViewportSize({ width: 1920, height: 1080 });
const logo = await readFile(path.join(root, "static", "icons", "logo.svg"), "base64");
const html = (await readFile(path.join(here, "stage.html"), "utf8")).replace(
  "logo.svg", `data:image/svg+xml;base64,${logo}`);
await stage.setContent(html);
for (const [index, item] of captions.entries()) {
  await stage.evaluate((text) => { document.getElementById("text").textContent = text; }, item.text);
  await stage.screenshot({ path: path.join(work, `s${index}.png`), scale: "css" });
}
await hush.close();
server.closeAllConnections();
server.close();

/** Writes an ffmpeg concat list in which each image lasts until the next one. */
async function list(name, items) {
  const lines = items.map((item, i) =>
    `file '${item.file}'\nduration ${((items[i + 1]?.at ?? end) - item.at).toFixed(3)}`);
  await writeFile(path.join(work, name), `${lines.join("\n")}\nfile '${items.at(-1).file}'\n`);
}
captions[0].at = 0;
frames[0].at = 0;
await list("stage.txt", captions.map((c, i) => ({ at: c.at, file: `s${i}.png` })));
await list("left.txt", frames.map((f) => ({ at: f.at, file: `l${f.id}.jpg` })));
await list("right.txt", frames.map((f) => ({ at: f.at, file: `r${f.id}.jpg` })));
const input = (name) => ["-f", "concat", "-safe", "0", "-i", name];
ffmpeg(...input("stage.txt"), ...input("left.txt"), ...input("right.txt"),
  "-filter_complex",
  "[0]fps=30[s];[1]fps=30[l];[2]fps=30[r];[s][l]overlay=30:165[a];[a][r]overlay=720:165,format=yuv420p",
  "-t", end.toFixed(2), "-c:v", "libx264", "-preset", "slow", "-crf", "20", "-movflags", "+faststart", "demo.mp4");
ffmpeg("-i", "demo.mp4", "-vf", "fps=8,scale=960:-2:flags=lanczos,palettegen", "-frames:v", "1", "-update", "1", "palette.png");
ffmpeg("-i", "demo.mp4", "-i", "palette.png", "-lavfi",
  "fps=8,scale=960:-2:flags=lanczos[v];[v][1:v]paletteuse=dither=none:diff_mode=rectangle", "demo.gif");
ffmpeg("-ss", (captions[6].at - 0.5).toFixed(2), "-i", "demo.mp4", "-frames:v", "1", "-update", "1", "-q:v", "4", "poster.jpg");
for (const [name, target] of [["demo.mp4", "assets"], ["demo.gif", "assets"], ["demo.mp4", "website"], ["poster.jpg", "website"]]) {
  await copyFile(path.join(work, name), path.join(root, target, name));
  console.log(`${target}/${name}: ${((await stat(path.join(work, name))).size / 1e6).toFixed(2)} MB`);
}
console.log(`${end.toFixed(1)} s, ${frames.length} captured frames`);
await rm(work, { recursive: true, force: true, maxRetries: 5 });
if (end < 30 || end > 60) {
  throw new Error("the video must be 30 to 60 seconds long");
}
