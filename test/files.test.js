import assert from "node:assert/strict";
import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  MAX_INPUT_BYTES,
  inspectPackageRoot,
  readStableFile,
  verifyPackageRoot,
  verifyStableFile,
} from "../src/files.js";

async function temporaryDirectory(t) {
  const directory = await mkdtemp(join(tmpdir(), "packvow-files-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test("inspectPackageRoot and verifyPackageRoot preserve an ordinary directory snapshot", async (t) => {
  const directory = await temporaryDirectory(t);
  const packageRoot = join(directory, "package");
  await mkdir(packageRoot);
  const reference = await inspectPackageRoot(packageRoot);
  assert.equal(reference.requested, packageRoot);
  assert.equal(typeof reference.resolved, "string");
  await verifyPackageRoot(reference);
});

test("inspectPackageRoot rejects missing, file, and final-link roots", async (t) => {
  const directory = await temporaryDirectory(t);
  const file = join(directory, "file");
  const target = join(directory, "target");
  const link = join(directory, "link");
  await writeFile(file, "x");
  await mkdir(target);
  await symlink(target, link, process.platform === "win32" ? "junction" : "dir");

  await assert.rejects(() => inspectPackageRoot(join(directory, "missing")));
  await assert.rejects(
    () => inspectPackageRoot(file),
    (error) => error.code === "INVALID_PACKAGE_ROOT",
  );
  await assert.rejects(
    () => inspectPackageRoot(link),
    (error) => error.code === "INVALID_PACKAGE_ROOT",
  );
});

test("verifyPackageRoot detects a changed root", async (t) => {
  const directory = await temporaryDirectory(t);
  const packageRoot = join(directory, "package");
  await mkdir(packageRoot);
  const reference = await inspectPackageRoot(packageRoot);
  await rename(packageRoot, join(directory, "moved-package"));
  await mkdir(packageRoot);
  await assert.rejects(
    () => verifyPackageRoot(reference),
    (error) => error.code === "PACKAGE_ROOT_CHANGED",
  );
});

test("readStableFile decodes and verifyStableFile rechecks the same file", async (t) => {
  const directory = await temporaryDirectory(t);
  const target = join(directory, "lock.json");
  await writeFile(target, "中文\n");
  const result = await readStableFile(target, "lock");
  assert.equal(result.text, "中文\n");
  await verifyStableFile(result.reference);
});

test("readStableFile rejects directories, BOM, malformed UTF-8, and oversized input", async (t) => {
  const directory = await temporaryDirectory(t);
  const bom = join(directory, "bom");
  const malformed = join(directory, "malformed");
  const oversized = join(directory, "oversized");
  await writeFile(bom, Buffer.from([0xef, 0xbb, 0xbf, 0x7b, 0x7d]));
  await writeFile(malformed, Buffer.from([0xc3, 0x28]));
  await writeFile(oversized, Buffer.alloc(MAX_INPUT_BYTES + 1));

  await assert.rejects(
    () => readStableFile(directory, "lock"),
    (error) => error.code === "INVALID_FILE",
  );
  await assert.rejects(
    () => readStableFile(bom, "lock"),
    (error) => error.code === "UTF8_BOM",
  );
  await assert.rejects(
    () => readStableFile(malformed, "package"),
    (error) => error.code === "INVALID_UTF8",
  );
  await assert.rejects(
    () => readStableFile(oversized, "lock"),
    (error) => error.code === "INPUT_TOO_LARGE",
  );
});

test("verifyStableFile detects replacement after reading", async (t) => {
  const directory = await temporaryDirectory(t);
  const target = join(directory, "lock.json");
  await writeFile(target, "{}\n");
  const { reference } = await readStableFile(target, "lock");
  await writeFile(target, '{"changed":true}\n');
  await assert.rejects(
    () => verifyStableFile(reference),
    (error) => error.code === "FILE_CHANGED",
  );
});
