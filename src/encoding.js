import { TextDecoder } from "node:util";

import { PackVowError } from "./errors.js";

const SOURCE_LABELS = new Map([
  ["lock", "lock file"],
  ["package", "package manifest"],
  ["npm-version", "npm version output"],
  ["npm-pack", "npm pack output"],
]);

function sourceLabel(source) {
  return SOURCE_LABELS.get(source) ?? "input";
}

export function decodeUtf8(bytes, source) {
  const label = sourceLabel(source);
  if (
    bytes.length >= 3
    && bytes[0] === 0xef
    && bytes[1] === 0xbb
    && bytes[2] === 0xbf
  ) {
    throw new PackVowError("UTF8_BOM", `${label} must not start with a UTF-8 BOM`);
  }

  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch (cause) {
    throw new PackVowError(
      "INVALID_UTF8",
      `${label} is not valid UTF-8`,
      { cause },
    );
  }
}

export function compareUtf8(left, right) {
  if (left === right) return 0;
  // UTF-8 sorts by scalar value. UTF-16 has the same order within the BMP.
  if (!/[\ud800-\udfff]/.test(left) && !/[\ud800-\udfff]/.test(right)) {
    return left < right ? -1 : 1;
  }
  // Keep the byte encoder's replacement semantics for isolated surrogates.
  const a = left.toWellFormed();
  const b = right.toWellFormed();
  const end = Math.min(a.length, b.length);
  for (let i = 0; i < end;) {
    const x = a.codePointAt(i);
    const y = b.codePointAt(i);
    if (x !== y) return x < y ? -1 : 1;
    i += x > 0xffff ? 2 : 1;
  }
  return Math.sign(a.length - b.length);
}
