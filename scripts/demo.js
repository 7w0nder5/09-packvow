// Rehearse a release in a new private directory. Only the demo's own files
// are created and removed. The lock lives outside the package under test.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rmdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../bin/packvow.js", import.meta.url));
const folder = await mkdtemp(join(tmpdir(), "packvow-demo-"));
const root = join(folder, "package");
const output = join(root, "dist");
const lock = join(folder, "paths.json");
const files = new Set();
const directories = [folder];

async function put(path, body) {
  await writeFile(path, body, { flag: "wx" });
  files.add(path);
}

function verify(label, status, expected) {
  const args = [cli, "check", root, "--lock", lock, "--verify-stability"];
  const result = spawnSync(process.execPath, args, { encoding: "utf8", windowsHide: true });
  assert.ifError(result.error);
  assert.equal(result.status, status, result.stderr);
  assert.equal(result.stderr, "");
  assert.deepEqual(JSON.parse(result.stdout), expected);
  process.stdout.write(label + "  [" + status + "]  " + result.stdout);
}

try {
  for (const path of [root, output]) {
    await mkdir(path);
    directories.push(path);
  }
  await put(join(root, "package.json"), JSON.stringify({
    name: "packvow-demo", version: "1.0.0", private: true, files: ["dist"],
  }));
  await put(lock, JSON.stringify({ schemaVersion: 1, files: ["dist/index.js", "package.json"] }));
  const extra = join(output, "debug.txt");
  await put(extra, "synthetic diagnostic\n");
  verify("before repair", 1, { missing: ["dist/index.js"], unexpected: ["dist/debug.txt"] });
  await unlink(extra);
  files.delete(extra);
  await put(join(output, "index.js"), "export const ready = true\n");
  verify("after repair ", 0, { missing: [], unexpected: [] });
} finally {
  for (const path of files) await unlink(path);
  for (const path of directories.reverse()) await rmdir(path);
}
