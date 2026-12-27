import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type BrowserContext, chromium, type Worker } from "playwright";
import type { LogEntry, Rule, State, Status } from "../../src/model.ts";
import { stateWith } from "../helpers.ts";

const built = fileURLToPath(new URL("../../dist/chrome", import.meta.url));

export interface Harness {
  context: BrowserContext;
  worker: Worker;
  extensionUrl: string;
  /** Saves these rules through the same message the editor uses. */
  use: (...rules: Rule[]) => Promise<Status>;
  saveState: (state: State) => Promise<Status>;
  log: () => Promise<LogEntry[]>;
  clearLog: () => Promise<void>;
  /** Closes the browser and starts it again with the same user profile. */
  restart: () => Promise<Harness>;
  close: () => Promise<void>;
}

/** Log entries are written in batches every 100 ms. */
const batchWritten = () => new Promise((resolve) => setTimeout(resolve, 300));

/** Starts Chromium with the built extension. `*.test` hosts resolve to this machine. */
export async function launch(
  options: {
    extraPermissions?: string[];
    folder?: string;
    scale?: number;
  } = {},
): Promise<Harness> {
  const folder = options.folder ?? (await mkdtemp(join(tmpdir(), "hushrule-")));
  let extension = built;
  if (options.extraPermissions) {
    extension = join(folder, "extension");
    await cp(built, extension, { recursive: true });
    const file = join(extension, "manifest.json");
    const manifest = JSON.parse(await readFile(file, "utf8"));
    manifest.permissions.push(...options.extraPermissions);
    await writeFile(file, JSON.stringify(manifest));
  }
  const context = await chromium.launchPersistentContext(
    join(folder, "profile"),
    {
      channel: process.env.CHANNEL ?? "chromium",
      headless: true,
      deviceScaleFactor: options.scale ?? 1,
      args: [
        `--disable-extensions-except=${extension}`,
        `--load-extension=${extension}`,
        "--host-resolver-rules=MAP *.test 127.0.0.1",
      ],
    },
  );
  const worker =
    context.serviceWorkers()[0] ??
    (await context.waitForEvent("serviceworker"));
  const extensionUrl = worker.url().replace(/background\.js$/, "");
  // A UI page stays open so that messages reach the worker the way they do in real use.
  const ui = await context.newPage();
  await ui.goto(`${extensionUrl}editor.html`);
  const send = (message: unknown) =>
    ui.evaluate((m) => chrome.runtime.sendMessage(m), message);
  const saveState = async (state: State) => {
    const reply = await send({ type: "save", state });
    if (!reply.ok) {
      throw new Error(reply.error);
    }
    return reply.value.status as Status;
  };
  return {
    context,
    worker,
    extensionUrl,
    saveState,
    use: (...rules) => saveState(stateWith(...rules)),
    log: async () => {
      await batchWritten();
      return (await send({ type: "log" })).value;
    },
    clearLog: async () => {
      await batchWritten();
      await send({ type: "clear-log" });
    },
    async restart() {
      await context.close();
      return launch({ folder });
    },
    async close() {
      await context.close();
      await rm(folder, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}
