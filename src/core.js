import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { PackVowError } from "./errors.js";
import {
  inspectPackageRoot,
  readStableFile,
  verifyPackageRoot,
  verifyStableFile,
} from "./files.js";
import { parseLock } from "./lock.js";
import { runNpmPack, runNpmVersion } from "./npm.js";
import { parsePackageManifest } from "./package.js";

function invalidInvocation() {
  return new PackVowError("INVALID_INVOCATION", "package root and lock file are required");
}

async function makeTemporaryWorkspace() {
  let root;
  try {
    root = await fs.mkdtemp(path.join(tmpdir(), "packvow-"));
    const cacheDirectory = path.join(root, "cache");
    const packDirectory = path.join(root, "pack");
    await Promise.all([fs.mkdir(cacheDirectory), fs.mkdir(packDirectory)]);
    return { root, cacheDirectory, packDirectory };
  } catch (cause) {
    if (root) {
      try {
        await fs.rm(root, { recursive: true, force: true });
      } catch {
        // Report the workspace creation failure without host details.
      }
    }
    throw new PackVowError(
      "TEMPORARY_WORKSPACE",
      "unable to create the temporary npm workspace",
      { cause },
    );
  }
}

async function removeTemporaryWorkspace(root) {
  try {
    await fs.rm(root, { recursive: true, force: true });
  } catch (cause) {
    throw new PackVowError(
      "TEMPORARY_CLEANUP",
      "unable to remove the temporary npm workspace",
      { cause },
    );
  }
}

async function assertNoPackedArtifact(packDirectory) {
  let entries;
  try {
    entries = await fs.readdir(packDirectory);
  } catch (cause) {
    throw new PackVowError(
      "TEMPORARY_WORKSPACE",
      "unable to inspect the temporary pack destination",
      { cause },
    );
  }
  if (entries.length !== 0) {
    throw new PackVowError(
      "UNEXPECTED_PACK_ARTIFACT",
      "npm pack dry-run created an unexpected package artifact",
    );
  }
}

export async function checkPackage(packageRootInput, lockInput, options = {}) {
  if (
    typeof packageRootInput !== "string"
    || packageRootInput.length === 0
    || typeof lockInput !== "string"
    || lockInput.length === 0
  ) {
    throw invalidInvocation();
  }

  const root = await inspectPackageRoot(packageRootInput);
  let lockPath;
  try {
    lockPath = path.resolve(lockInput);
  } catch (cause) {
    throw new PackVowError("INVALID_LOCK", "lock file path is invalid", { cause });
  }

  const lock = await readStableFile(lockPath, "lock");
  const expected = parseLock(lock.text);
  const packageFile = await readStableFile(path.join(root.resolved, "package.json"), "package");
  parsePackageManifest(packageFile.text);

  await runNpmVersion({ cwd: root.resolved, env: options.env, signal: options.signal });

  const temporary = await makeTemporaryWorkspace();
  try {
    const actual = await runNpmPack({
      cacheDirectory: temporary.cacheDirectory,
      cwd: root.resolved,
      env: options.env,
      packDirectory: temporary.packDirectory,
      signal: options.signal,
    });
    await assertNoPackedArtifact(temporary.packDirectory);
    await Promise.all([
      verifyPackageRoot(root),
      verifyStableFile(lock.reference),
      verifyStableFile(packageFile.reference),
    ]);

    const expectedSet = new Set(expected);
    const actualSet = new Set(actual);
    return {
      missing: expected.filter((file) => !actualSet.has(file)),
      unexpected: actual.filter((file) => !expectedSet.has(file)),
    };
  } finally {
    await removeTemporaryWorkspace(temporary.root);
  }
}
