import { compareUtf8 } from "./encoding.js";
import { PackVowError } from "./errors.js";

export const MAX_FILE_COUNT = 100_000;

function invalidPath(source) {
  const label = source === "lock" ? "lock file" : "npm pack output";
  return new PackVowError("INVALID_PACKAGE_PATH", `${label} contains an invalid package path`);
}

export function validatePackagePath(value, source = "npm-pack") {
  if (
    typeof value !== "string"
    || value.length === 0
    || !value.isWellFormed()
    || value.includes("\0")
    || value.includes("\\")
    || value.startsWith("/")
    || /^[A-Za-z]:/.test(value)
  ) {
    throw invalidPath(source);
  }

  const segments = value.split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    throw invalidPath(source);
  }
  return value;
}

export function sortUtf8(values) {
  return [...values].sort(compareUtf8);
}
