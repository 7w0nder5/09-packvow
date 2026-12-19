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
  if (/^[\x00-\x7f]*$/.test(left) && /^[\x00-\x7f]*$/.test(right)) {
    return left === right ? 0 : left < right ? -1 : 1;
  }
  return Buffer.compare(Buffer.from(left, "utf8"), Buffer.from(right, "utf8"));
}
