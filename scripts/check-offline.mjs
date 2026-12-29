// Fails when the built extension gains a permission, loosens its policy, or uses an API that
// could send data out. It is a tripwire for reviewed source, not a proof about hostile code.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EXTENSION_CSP } from "./manifest.mjs";

const PERMISSIONS = [
  "declarativeNetRequestWithHostAccess",
  "storage",
  "webRequest",
];

const RUNS_REMOTE_CODE = [
  /\beval\b/,
  /\bnew Function\b/,
  /\bimport\s*\(/,
  /\bimportScripts\b/,
];
const NETWORK = [
  /\bfetch\s*\(/,
  /\bXMLHttpRequest\b/,
  /\bWebSocket\b/,
  /\bWebTransport\b/,
  /\bEventSource\b/,
  /\bsendBeacon\b/,
  /\bRTCPeerConnection\b/,
];
const NAVIGATION = [
  /\bchrome\.(tabs|windows|downloads|identity|sidePanel|userScripts)\b/,
  /\bwindow\.open\b/,
  /\blocation\s*(\.\s*(href|assign|replace)\b|=[^=])/,
  /\bsetUninstallURL\b/,
  /\bsendNativeMessage\b|\bconnectNative\b/,
  /\bexecuteScript\b/,
];
const URL_LITERAL = [/["'`](https?|wss?):\/\/(?!localhost\b)[a-z0-9]/i];

/** Labels that name an API without using it. */
const LABELS = new Map([
  ["ui/form.js", 'websocket: "WebSocket"'],
  ["importers.js", 'WebSocket: "websocket"'],
]);

/** Blanks double-quoted strings that contain a space: sentences for the user, not code. */
function withoutProse(source) {
  return source.replace(/"(?:[^"\\\n]|\\.)*"/g, (literal) =>
    literal.includes(" ") ? '""' : literal,
  );
}

function withoutComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

/**
 * @param {Map<string, string>} files relative path to text
 * @returns {string[]} problems
 */
export function findProblems(files) {
  const problems = [];
  const manifest = JSON.parse(files.get("manifest.json") ?? "{}");
  const expect = (label, actual, expected) => {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      problems.push(`manifest.json: ${label} is ${JSON.stringify(actual)}`);
    }
  };
  expect("content_security_policy", manifest.content_security_policy, {
    extension_pages: EXTENSION_CSP,
  });
  expect("permissions", manifest.permissions, PERMISSIONS);
  expect("optional_permissions", manifest.optional_permissions, ["scripting"]);
  expect("host_permissions", manifest.host_permissions, ["<all_urls>"]);
  for (const key of [
    "content_scripts",
    "externally_connectable",
    "web_accessible_resources",
    "update_url",
    "sandbox",
  ]) {
    expect(key, manifest[key], undefined);
  }

  for (const [name, text] of files) {
    if (name.endsWith(".html")) {
      for (const [, value] of text.matchAll(
        /\b(?:src|href|action)="([^"]*)"/g,
      )) {
        if (/^([a-z]+:|\/\/)/i.test(value)) {
          problems.push(`${name}: loads or links to ${value}`);
        }
      }
      continue;
    }
    if (!name.endsWith(".js")) {
      continue;
    }
    const source = withoutProse(withoutComments(text)).replace(
      LABELS.get(name) ?? "",
      "",
    );
    // The page wrapper has to name fetch and XMLHttpRequest, because it replaces them.
    const network =
      name === "page/hook.js"
        ? NETWORK.filter((p) => !/fetch|XMLHttp/.test(p.source))
        : NETWORK;
    for (const pattern of [
      ...RUNS_REMOTE_CODE,
      ...network,
      ...NAVIGATION,
      ...URL_LITERAL,
    ]) {
      const found = pattern.exec(source);
      if (found) {
        problems.push(`${name}: uses ${found[0].trim()}`);
      }
    }
  }
  return problems;
}

async function readTexts(folder) {
  const files = new Map();
  for (const entry of await readdir(folder, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (entry.isFile() && /\.(js|html|json)$/.test(entry.name)) {
      const file = path.join(entry.parentPath, entry.name);
      files.set(
        path.relative(folder, file).split(path.sep).join("/"),
        await readFile(file, "utf8"),
      );
    }
  }
  return files;
}

const script = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === script) {
  let failed = false;
  for (const browser of ["chrome", "firefox"]) {
    const files = await readTexts(
      path.join(path.dirname(script), "..", "dist", browser),
    );
    const problems = findProblems(files);
    failed ||= problems.length > 0;
    console.log(
      problems.length > 0
        ? `${browser}: ${problems.length} problems\n  ${problems.join("\n  ")}`
        : `${browser}: ${files.size} files checked, no network or navigation API, permissions and policy as expected`,
    );
  }
  process.exitCode = failed ? 1 : 0;
}
