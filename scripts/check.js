import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { HELP_TEXT, VERSION } from "../src/cli.js";
import { MAX_INPUT_BYTES } from "../src/files.js";
import {
  MAX_STREAM_BYTES,
  PACK_TIMEOUT_MS,
  VERSION_TIMEOUT_MS,
} from "../src/npm.js";
import { MAX_FILE_COUNT } from "../src/paths.js";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const packageJson = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
const lockJson = JSON.parse(
  await readFile(new URL("../package-lock.json", import.meta.url), "utf8"),
);
const executable = await readFile(new URL("../bin/packvow.js", import.meta.url), "utf8");

assert.equal(packageJson.name, "packvow");
assert.equal(packageJson.version, VERSION);
assert.equal(packageJson.description, "Compare npm's offline dry-run pack file set with an exact versioned lock.");
assert.equal(packageJson.private, true);
assert.equal(packageJson.type, "module");
assert.equal(packageJson.license, "MIT");
assert.deepEqual(packageJson.engines, { node: ">=22.21.0", npm: ">=10 <12" });
assert.equal(packageJson.bin.packvow, "./bin/packvow.js");
assert.equal(packageJson.scripts.demo, "node scripts/demo.js");
assert.deepEqual(packageJson.files, [
  "bin",
  "src",
  "LICENSE",
  "README.md",
  "README.zh-CN.md",
]);
assert.equal(packageJson.dependencies, undefined);
assert.equal(lockJson.name, packageJson.name);
assert.equal(lockJson.version, packageJson.version);
assert.equal(lockJson.packages[""].name, packageJson.name);
assert.equal(lockJson.packages[""].version, packageJson.version);
assert.deepEqual(lockJson.packages[""].engines, packageJson.engines);
assert.equal(MAX_INPUT_BYTES, 16_777_216);
assert.equal(MAX_STREAM_BYTES, 16_777_216);
assert.equal(MAX_FILE_COUNT, 100_000);
assert.equal(VERSION_TIMEOUT_MS, 10_000);
assert.equal(PACK_TIMEOUT_MS, 60_000);
assert.ok(HELP_TEXT.endsWith("\n"));
assert.ok(executable.startsWith("#!/usr/bin/env node\n"));

async function javascriptFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries.sort((left, right) =>
    left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
  )) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await javascriptFiles(target));
    else if (entry.isFile() && entry.name.endsWith(".js")) files.push(target);
  }
  return files;
}

for (const directory of ["bin", "scripts", "src", "test"]) {
  for (const file of await javascriptFiles(path.join(root, directory))) {
    const checked = spawnSync(process.execPath, ["--check", file], {
      cwd: root,
      encoding: "utf8",
    });
    assert.equal(checked.error, undefined);
    assert.equal(checked.status, 0, checked.stderr);
  }
}

process.stdout.write("PackVow checks passed.\n");
