import { compareUtf8 } from "./encoding.js";
import { PackVowError } from "./errors.js";
import { parseStrictJson } from "./json.js";
import { MAX_FILE_COUNT, validatePackagePath } from "./paths.js";

const LOCK_FIELDS = new Set(["schemaVersion", "files"]);

function invalid(message) {
  return new PackVowError("INVALID_LOCK", message);
}

export function parseLock(source) {
  const root = parseStrictJson(source, "lock");
  if (root.type !== "object") throw invalid("lock file must contain an object");
  if (
    root.members.length !== 2
    || root.members.some(({ key }) => !LOCK_FIELDS.has(key))
    || !root.byKey.has("schemaVersion")
    || !root.byKey.has("files")
  ) {
    throw invalid("lock file must contain only schemaVersion and files");
  }

  const schemaVersion = root.byKey.get("schemaVersion").value;
  if (schemaVersion.type !== "number" || schemaVersion.raw !== "1") {
    throw invalid("lock file schemaVersion must be exactly 1");
  }

  const filesNode = root.byKey.get("files").value;
  if (filesNode.type !== "array") throw invalid("lock file files must be an array");
  if (filesNode.items.length > MAX_FILE_COUNT) {
    throw invalid(`lock file files must not exceed ${MAX_FILE_COUNT} entries`);
  }

  const files = filesNode.items.map((item) => {
    if (item.type !== "string") throw invalid("lock file files must contain only strings");
    return validatePackagePath(item.value, "lock");
  });

  for (let index = 1; index < files.length; index += 1) {
    if (compareUtf8(files[index - 1], files[index]) >= 0) {
      throw invalid("lock file files must be strictly sorted by UTF-8 bytes");
    }
  }
  return files;
}
