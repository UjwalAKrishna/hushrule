import assert from "node:assert/strict";
import { test } from "node:test";
import { crc32 } from "node:zlib";
import { findProblems } from "../scripts/check-offline.mjs";
import { manifestFor } from "../scripts/manifest.mjs";
import { zip } from "../scripts/zip.mjs";

test("the zip does not depend on insertion order and holds the data as is", () => {
  const a = Buffer.from("alpha");
  const b = Buffer.from("beta");
  const one = zip(
    new Map([
      ["b.txt", b],
      ["a/a.txt", a],
    ]),
  );
  const two = zip(
    new Map([
      ["a/a.txt", a],
      ["b.txt", b],
    ]),
  );
  assert.ok(one.equals(two));
  assert.equal(one.readUInt32LE(0), 0x04034b50);
  assert.equal(one.readUInt32LE(14), crc32(a));
  assert.ok(one.includes(a) && one.includes(b));
  assert.equal(one.readUInt16LE(one.length - 12), 2);
});

const check = (name: string, text: string, manifest = {}) =>
  findProblems(
    new Map([
      [
        "manifest.json",
        JSON.stringify({ ...manifestFor("chrome", "1.0.0"), ...manifest }),
      ],
      [name, text],
    ]),
  );

test("the offline check passes clean code and prose about APIs", () => {
  assert.deepEqual(check("a.js", 'const t = "calls fetch() for you";'), []);
  assert.deepEqual(check("a.js", "// fetch('https://x.test')\nlet a;"), []);
});

test("the offline check catches network, navigation and remote code", () => {
  for (const code of [
    "fetch(u)",
    "new WebSocket(u)",
    "navigator.sendBeacon(u)",
    "new RTCPeerConnection()",
    "chrome.tabs.create({ url })",
    "location.href = u",
    "location = u",
    "await import(u)",
    'const u = "https://collector.test/x";',
    "chrome.runtime.setUninstallURL(u)",
  ]) {
    assert.equal(check("a.js", code).length, 1, code);
  }
  assert.equal(check("a.html", '<script src="https://x.test/a.js">').length, 1);
});

test("the offline check catches a changed manifest", () => {
  const permissions = ["storage", "tabs"];
  assert.equal(check("a.js", "", { permissions }).length, 1);
  const loose = { extension_pages: "script-src 'self'" };
  assert.equal(check("a.js", "", { content_security_policy: loose }).length, 1);
  const scripts = [{ matches: ["<all_urls>"], js: ["x.js"] }];
  assert.equal(check("a.js", "", { content_scripts: scripts }).length, 1);
});
