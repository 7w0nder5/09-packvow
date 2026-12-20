import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { compareUtf8 } from "./encoding.js";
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

export async function withTemporaryWorkspace(
  operation,
  {
    create = makeTemporaryWorkspace,
    remove = removeTemporaryWorkspace,
  } = {},
) {
  const temporary = await create();
  let operationFailed = false;
  try {
    return await operation(temporary);
  } catch (error) {
    operationFailed = true;
    throw error;
  } finally {
    try {
      await remove(temporary.root);
    } catch (cleanupError) {
      if (!operationFailed) throw cleanupError;
    }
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

export function compareFileSets(expected, actual) {
  const missing = [];
  const unexpected = [];
  let expectedIndex = 0;
  let actualIndex = 0;

  while (expectedIndex < expected.length && actualIndex < actual.length) {
    const expectedPath = expected[expectedIndex];
    const actualPath = actual[actualIndex];
    if (expectedPath === actualPath) {
      expectedIndex += 1;
      actualIndex += 1;
    } else if (compareUtf8(expectedPath, actualPath) < 0) {
      missing.push(expectedPath);
      expectedIndex += 1;
    } else {
      unexpected.push(actualPath);
      actualIndex += 1;
    }
  }
  while (expectedIndex < expected.length) missing.push(expected[expectedIndex++]);
  while (actualIndex < actual.length) unexpected.push(actual[actualIndex++]);
  return { missing, unexpected };
}

function sameFileSet(first, second) {
  return first.length === second.length
    && first.every((file, index) => file === second[index]);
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

  const initialNpm = await runNpmVersion({
    cwd: root.resolved,
    env: options.env,
    signal: options.signal,
  });

  return withTemporaryWorkspace(async (temporary) => {
    const pack = () => runNpmPack({
      cacheDirectory: temporary.cacheDirectory,
      cwd: root.resolved,
      env: options.env,
      packDirectory: temporary.packDirectory,
      signal: options.signal,
    });
    const first = await pack();
    await assertNoPackedArtifact(temporary.packDirectory);
    let actual = first;
    if (options.verifyStability === true) {
      actual = await pack();
      await assertNoPackedArtifact(temporary.packDirectory);
      if (!sameFileSet(first, actual)) {
        throw new PackVowError(
          "PACKAGE_ROOT_CHANGED",
          "npm pack file set changed during the stability check",
        );
      }
    }
    const finalNpm = await runNpmVersion({
      cwd: root.resolved,
      env: options.env,
      signal: options.signal,
    });
    if (initialNpm.version !== finalNpm.version) {
      throw new PackVowError(
        "NPM_VERSION_CHANGED",
        "npm version changed during the check",
      );
    }
    await Promise.all([
      verifyPackageRoot(root),
      verifyStableFile(lock.reference),
      verifyStableFile(packageFile.reference),
    ]);

    return compareFileSets(expected, actual);
  });
}
