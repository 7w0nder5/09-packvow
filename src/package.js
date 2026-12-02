import { PackVowError } from "./errors.js";
import { parseStrictJson } from "./json.js";

const FORBIDDEN_SCRIPTS = new Set(["prepublishOnly", "prepack", "prepare"]);

export function parsePackageManifest(source) {
  const root = parseStrictJson(source, "package");
  if (root.type !== "object") {
    throw new PackVowError("INVALID_PACKAGE", "package manifest must contain an object");
  }

  const scriptsMember = root.byKey.get("scripts");
  if (!scriptsMember) return;
  if (scriptsMember.value.type !== "object") {
    throw new PackVowError(
      "INVALID_PACKAGE",
      "package manifest scripts must be an object when present",
    );
  }

  if (scriptsMember.value.members.some(({ key }) => FORBIDDEN_SCRIPTS.has(key))) {
    throw new PackVowError(
      "PACKAGE_LIFECYCLE_SCRIPT",
      "package manifest must not define prepublishOnly, prepack, or prepare",
    );
  }
}
