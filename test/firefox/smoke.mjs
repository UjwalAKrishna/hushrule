// Installs the built Firefox add-on through geckodriver and checks that rules work there.
// Needs Firefox and geckodriver. GECKODRIVER and FIREFOX name the programs if they are not
// where the system looks for them.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";

const PORT = 18460;
const DRIVER_PORT = 18461;
const APP = `http://app.test:${PORT}`;
const API = `http://api.test:${PORT}`;
const ADDON_ID = "hushrule@ujwalakrishna.github.io";
const UUID = "6f1f0d3c-0c7c-4b1e-9d0e-2f6d5a1c7b11";
const EDITOR = `moz-extension://${UUID}/editor.html`;

const seen = [];
const server = createServer((request, response) => {
  if (request.url === "/favicon.ico") {
    response.writeHead(404).end();
    return;
  }
  seen.push({ path: request.url, headers: request.headers });
  response.setHeader("access-control-allow-origin", "*");
  response.setHeader("cache-control", "no-store");
  response.setHeader("content-type", "text/html");
  response.end("<!doctype html><title>page</title>ok");
});
await new Promise((resolve) => server.listen(PORT, "127.0.0.1", resolve));

const driver = spawn(
  process.env.GECKODRIVER ?? "geckodriver",
  // System access is what lets the driver open the add-on's own pages.
  ["--port", String(DRIVER_PORT), "--allow-system-access"],
  { stdio: ["ignore", "ignore", "inherit"] },
);

async function call(method, path, body) {
  const response = await fetch(`http://127.0.0.1:${DRIVER_PORT}${path}`, {
    method,
    ...(body && {
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
  const { value } = await response.json();
  if (!response.ok) {
    throw new Error(`${method} ${path}: ${value.error}: ${value.message}`);
  }
  return value;
}

async function until(label, check) {
  let last;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    last = await check();
    if (last) {
      return last;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`timed out waiting for ${label}`);
}

const block = (value) => ({
  match: { kind: "filter", value },
  action: { type: "block" },
});
const rules = {
  format: "hushrule",
  version: 1,
  profiles: [
    {
      name: "Smoke",
      rules: [
        {
          name: "Header",
          sites: ["app.test"],
          match: { kind: "filter", value: "" },
          action: {
            type: "headers",
            changes: [
              { target: "request", operation: "set", name: "X-A", value: "1" },
            ],
          },
        },
        { name: "Stop", ...block("/blocked") },
        {
          name: "Move",
          match: { kind: "regex", value: "^http://api\\.test:18460/old/(.*)$" },
          action: { type: "redirect", to: `${API}/new/\\1` },
        },
        {
          name: "Fake",
          match: { kind: "filter", value: "/fake" },
          action: {
            type: "mock",
            status: 503,
            contentType: "text/plain",
            body: "mocked",
          },
        },
      ],
    },
  ],
};

let session;
try {
  await until("geckodriver", () =>
    call("GET", "/status").then(
      (status) => status.ready,
      () => false,
    ),
  );
  const created = await call("POST", "/session", {
    capabilities: {
      alwaysMatch: {
        "moz:firefoxOptions": {
          ...(process.env.FIREFOX && { binary: process.env.FIREFOX }),
          args: ["-headless"],
          prefs: {
            "network.dns.localDomains": "app.test,api.test",
            "extensions.webextensions.uuids": JSON.stringify({
              [ADDON_ID]: UUID,
            }),
            // Accepts the optional permission without the browser's own dialog.
            "extensions.webextOptionalPermissionPrompts": false,
          },
        },
      },
    },
  });
  session = `/session/${created.sessionId}`;
  console.log(`Firefox ${created.capabilities.browserVersion}`);
  const go = (url) => call("POST", `${session}/url`, { url });
  const run = (script, ...args) =>
    call("POST", `${session}/execute/sync`, { script, args });
  const runAsync = (script, ...args) =>
    call("POST", `${session}/execute/async`, { script, args });
  const click = async (xpath) => {
    const found = await until(xpath, () =>
      call("POST", `${session}/element`, {
        using: "xpath",
        value: xpath,
      }).catch(() => undefined),
    );
    await call(
      "POST",
      `${session}/element/${Object.values(found)[0]}/click`,
      {},
    );
  };
  const text = () => run("return document.body.innerText");
  const openEditor = async () => {
    await go(EDITOR);
    await until("the editor", () =>
      run("return document.getElementById('panel').childElementCount > 0"),
    );
  };

  const archive = (await readdir("dist")).find((name) =>
    name.endsWith("-firefox.zip"),
  );
  const addon = await readFile(`dist/${archive}`, "base64");
  await call("POST", `${session}/moz/addon/install`, {
    addon,
    temporary: true,
  });

  await openEditor();
  await click("//button[@id='tab-transfer']");
  await run(
    "document.querySelector('textarea').value = arguments[0]",
    JSON.stringify(rules),
  );
  await click("//button[.='Read pasted JSON']");
  await click("//button[.='Add to my profiles']");
  await click("//nav//button[contains(., 'Smoke')]");
  await until("three rules in force", async () =>
    (await text()).includes("3 active in Smoke"),
  );
  console.log("ok: import and activation");

  const fetchStatus = (url) =>
    runAsync(
      "const [url, done] = arguments; fetch(url).then(async (r) => done([r.status, r.url, await r.text()]), () => done(['failed']));",
      url,
    );
  await go(`${APP}/`);
  assert.equal(seen.at(-1).headers["x-a"], "1");
  await fetchStatus(`${API}/plain`);
  assert.equal(seen.at(-1).headers["x-a"], "1");
  console.log("ok: request header, on the site and on what it loads");

  const before = seen.length;
  assert.deepEqual(await fetchStatus(`${API}/blocked`), ["failed"]);
  assert.equal(seen.length, before);
  console.log("ok: block");

  assert.equal((await fetchStatus(`${API}/old/x`))[1], `${API}/new/x`);
  console.log("ok: redirect with a capture");

  await openEditor();
  await click("//button[@id='tab-log']");
  const log = await until("log entries", async () => {
    const content = await text();
    return /Header/.test(content) && /Move/.test(content) ? content : undefined;
  });
  assert.match(log, /Stop\s+GET http:\/\/api\.test:18460\/blocked/);
  console.log("ok: log names the header, block and redirect rules");

  await click("//button[@id='tab-privacy']");
  await click("//label[input[@aria-label='Page access']]");
  await until("page access", async () =>
    (await text()).includes("4 active in Smoke"),
  );
  await go(`${APP}/`);
  const count = seen.length;
  assert.deepEqual(await fetchStatus(`${API}/fake`), [
    503,
    `${API}/fake`,
    "mocked",
  ]);
  assert.equal(seen.length, count);
  console.log("ok: page access and mock");

  await openEditor();
  const leaked = await runAsync(
    "const [url, done] = arguments; window.fetch(url).then(() => done('sent'), () => done('refused'));",
    `${API}/leak`,
  );
  assert.equal(leaked, "refused");
  assert.ok(!seen.some((item) => item.path === "/leak"));
  console.log("ok: fetch from the editor page is refused");
} finally {
  if (session) {
    await call("DELETE", session).catch(() => undefined);
  }
  driver.kill();
  server.closeAllConnections();
  server.close();
}
