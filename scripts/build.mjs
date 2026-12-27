// Compiles the extension and writes dist/<browser>/ for loading unpacked, one zip per browser
// and dist/SHA256SUMS.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { manifestFor } from "./manifest.mjs";
import { zip } from "./zip.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const tscPackage = createRequire(import.meta.url).resolve(
  "typescript/package.json",
);
const tscBin = JSON.parse(await readFile(tscPackage, "utf8")).bin.tsc;
const tsc = path.join(path.dirname(tscPackage), tscBin);
const { version } = JSON.parse(
  await readFile(path.join(root, "package.json"), "utf8"),
);

/** Reads a folder into a map from forward-slash relative path to contents. */
async function readTree(folder) {
  const files = new Map();
  const entries = await readdir(folder, {
    recursive: true,
    withFileTypes: true,
  });
  for (const entry of entries.filter((item) => item.isFile())) {
    const file = path.join(entry.parentPath, entry.name);
    const name = path.relative(folder, file).split(path.sep).join("/");
    files.set(name, await readFile(file));
  }
  return files;
}

for (const folder of ["build", "dist"]) {
  await rm(path.join(root, folder), { recursive: true, force: true });
}
for (const project of ["tsconfig.build.json", "tsconfig.page.json"]) {
  execFileSync(process.execPath, [tsc, "-p", project], {
    cwd: root,
    stdio: "inherit",
  });
}

const common = new Map([
  ...(await readTree(path.join(root, "static"))),
  ...(await readTree(path.join(root, "build", "js"))),
  ...(await readTree(path.join(root, "build", "page"))),
  ["LICENSE", await readFile(path.join(root, "LICENSE"))],
]);

const sums = [];
for (const browser of ["chrome", "firefox"]) {
  const files = new Map(common);
  const manifest = `${JSON.stringify(manifestFor(browser, version), null, 2)}\n`;
  files.set("manifest.json", Buffer.from(manifest));
  for (const [name, data] of files) {
    const target = path.join(root, "dist", browser, name);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, data);
  }
  const archive = `hushrule-${version}-${browser}.zip`;
  const bytes = zip(files);
  await writeFile(path.join(root, "dist", archive), bytes);
  sums.push(
    `${createHash("sha256").update(bytes).digest("hex")}  ${archive}\n`,
  );
}
await writeFile(path.join(root, "dist", "SHA256SUMS"), sums.join(""));
process.stdout.write(sums.join(""));
