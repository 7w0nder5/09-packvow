import { constants, promises as fs } from "node:fs";
import path from "node:path";

import { decodeUtf8 } from "./encoding.js";
import { PackVowError } from "./errors.js";

export const MAX_INPUT_BYTES = 16_777_216;
const READ_BUFFER_BYTES = 64 * 1024;

const FILE_LABELS = new Map([
  ["lock", "lock file"],
  ["package", "package manifest"],
]);

function fileLabel(source) {
  return FILE_LABELS.get(source) ?? "input file";
}

function sameSnapshot(left, right) {
  return left.dev === right.dev
    && left.ino === right.ino
    && left.mode === right.mode
    && left.size === right.size
    && left.mtimeNs === right.mtimeNs
    && left.ctimeNs === right.ctimeNs;
}

function fileError(code, message, cause) {
  return new PackVowError(code, message, cause === undefined ? undefined : { cause });
}

async function lstatSafe(target, message) {
  try {
    return await fs.lstat(target, { bigint: true });
  } catch (cause) {
    throw fileError("FILESYSTEM_ERROR", message, cause);
  }
}

function assertOrdinaryFile(stats, label) {
  if (stats.isSymbolicLink() || !stats.isFile()) {
    throw fileError("INVALID_FILE", `${label} must be an existing ordinary file`);
  }
  if (stats.size > BigInt(MAX_INPUT_BYTES)) {
    throw fileError("INPUT_TOO_LARGE", `${label} exceeds ${MAX_INPUT_BYTES} bytes`);
  }
}

function assertOrdinaryDirectory(stats) {
  if (stats.isSymbolicLink() || !stats.isDirectory()) {
    throw fileError("INVALID_PACKAGE_ROOT", "package root must be an existing ordinary directory");
  }
}

export async function inspectPackageRoot(input) {
  let requested;
  try {
    requested = path.resolve(input);
  } catch (cause) {
    throw fileError("INVALID_PACKAGE_ROOT", "package root is invalid", cause);
  }

  const initial = await lstatSafe(requested, "unable to inspect package root");
  assertOrdinaryDirectory(initial);

  let resolved;
  try {
    resolved = await fs.realpath(requested);
  } catch (cause) {
    throw fileError("FILESYSTEM_ERROR", "unable to resolve package root", cause);
  }
  const resolvedStats = await lstatSafe(resolved, "unable to inspect resolved package root");
  assertOrdinaryDirectory(resolvedStats);
  if (!sameSnapshot(initial, resolvedStats)) {
    throw fileError("PACKAGE_ROOT_CHANGED", "package root changed while being inspected");
  }

  return { requested, resolved, snapshot: initial };
}

export async function verifyPackageRoot(reference) {
  const requestedStats = await lstatSafe(
    reference.requested,
    "unable to recheck package root",
  );
  const resolvedStats = await lstatSafe(
    reference.resolved,
    "unable to recheck resolved package root",
  );
  assertOrdinaryDirectory(requestedStats);
  assertOrdinaryDirectory(resolvedStats);
  if (
    !sameSnapshot(reference.snapshot, requestedStats)
    || !sameSnapshot(reference.snapshot, resolvedStats)
  ) {
    throw fileError("PACKAGE_ROOT_CHANGED", "package root changed during the check");
  }
}

export async function readStableFile(target, source) {
  const label = fileLabel(source);
  const initial = await lstatSafe(target, `unable to inspect ${label}`);
  assertOrdinaryFile(initial, label);

  let resolved;
  try {
    resolved = await fs.realpath(target);
  } catch (cause) {
    throw fileError("FILESYSTEM_ERROR", `unable to resolve ${label}`, cause);
  }
  const resolvedStats = await lstatSafe(resolved, `unable to inspect resolved ${label}`);
  assertOrdinaryFile(resolvedStats, label);
  if (!sameSnapshot(initial, resolvedStats)) {
    throw fileError("FILE_CHANGED", `${label} changed while being inspected`);
  }

  const noFollow = typeof constants.O_NOFOLLOW === "number" ? constants.O_NOFOLLOW : 0;
  let handle;
  let bytes;
  try {
    handle = await fs.open(resolved, constants.O_RDONLY | noFollow);
    const openedStats = await handle.stat({ bigint: true });
    const openedPathStats = await lstatSafe(resolved, `unable to inspect opened ${label}`);
    assertOrdinaryFile(openedStats, label);
    assertOrdinaryFile(openedPathStats, label);
    if (
      !sameSnapshot(initial, openedStats)
      || !sameSnapshot(openedStats, openedPathStats)
    ) {
      throw fileError("FILE_CHANGED", `${label} changed while being opened`);
    }

    const chunks = [];
    let total = 0;
    while (true) {
      const capacity = Math.min(READ_BUFFER_BYTES, MAX_INPUT_BYTES - total + 1);
      const buffer = Buffer.allocUnsafe(capacity);
      const { bytesRead } = await handle.read(buffer, 0, capacity, total);
      if (bytesRead === 0) break;
      total += bytesRead;
      if (total > MAX_INPUT_BYTES) {
        throw fileError("INPUT_TOO_LARGE", `${label} exceeds ${MAX_INPUT_BYTES} bytes`);
      }
      chunks.push(buffer.subarray(0, bytesRead));
    }

    const finalHandleStats = await handle.stat({ bigint: true });
    const finalPathStats = await lstatSafe(resolved, `unable to recheck ${label}`);
    assertOrdinaryFile(finalHandleStats, label);
    assertOrdinaryFile(finalPathStats, label);
    if (
      !sameSnapshot(openedStats, finalHandleStats)
      || !sameSnapshot(openedStats, finalPathStats)
      || BigInt(total) !== openedStats.size
    ) {
      throw fileError("FILE_CHANGED", `${label} changed while being read`);
    }

    await handle.close();
    handle = undefined;
    bytes = Buffer.concat(chunks, total);
  } catch (error) {
    if (error instanceof PackVowError) throw error;
    throw fileError("FILESYSTEM_ERROR", `unable to read ${label}`, error);
  } finally {
    if (handle) {
      try {
        await handle.close();
      } catch {
        // Preserve the primary failure without exposing host error details.
      }
    }
  }

  return {
    text: decodeUtf8(bytes, source),
    reference: { requested: target, resolved, snapshot: initial, source },
  };
}

export async function verifyStableFile(reference) {
  const label = fileLabel(reference.source);
  const requestedStats = await lstatSafe(reference.requested, `unable to recheck ${label}`);
  const resolvedStats = await lstatSafe(
    reference.resolved,
    `unable to recheck resolved ${label}`,
  );
  assertOrdinaryFile(requestedStats, label);
  assertOrdinaryFile(resolvedStats, label);
  if (
    !sameSnapshot(reference.snapshot, requestedStats)
    || !sameSnapshot(reference.snapshot, resolvedStats)
  ) {
    throw fileError("FILE_CHANGED", `${label} changed during the check`);
  }
}
