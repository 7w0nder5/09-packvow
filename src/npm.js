import { spawn } from "node:child_process";

import { decodeUtf8 } from "./encoding.js";
import { PackVowError } from "./errors.js";
import { parseStrictJson } from "./json.js";
import { MAX_FILE_COUNT, sortUtf8, validatePackagePath } from "./paths.js";

export const MAX_STREAM_BYTES = 16_777_216;
export const VERSION_TIMEOUT_MS = 10_000;
export const PACK_TIMEOUT_MS = 60_000;

const VERSION_COMMAND_WINDOWS = "npm.cmd --version";
const PACK_ARGUMENTS = [
  "pack",
  ".",
  "--dry-run",
  "--json",
  "--ignore-scripts",
  "--offline",
  "--workspaces=false",
  "--include-workspace-root=false",
  "--logs-max=0",
  "--update-notifier=false",
];
const PACK_COMMAND_WINDOWS = `npm.cmd ${PACK_ARGUMENTS.join(" ")}`;

function subprocessError(label, detail, cause) {
  return new PackVowError(
    "NPM_SUBPROCESS",
    `${label} ${detail}`,
    cause === undefined ? undefined : { cause },
  );
}

function terminateProcess(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;

  if (process.platform === "win32" && Number.isInteger(child.pid)) {
    try {
      const killer = spawn(
        "taskkill",
        ["/pid", String(child.pid), "/t", "/f"],
        { shell: false, stdio: "ignore", windowsHide: true },
      );
      killer.once("error", () => {
        try {
          child.kill();
        } catch {
          // The bounded process will still settle if it already exited.
        }
      });
      killer.once("close", () => {
        if (child.exitCode === null && child.signalCode === null) {
          try {
            child.kill();
          } catch {
            // The bounded process will still settle if it already exited.
          }
        }
      });
      killer.unref();
      return;
    } catch {
      // Fall through to the direct termination attempt.
    }
  }

  try {
    child.kill("SIGKILL");
  } catch {
    // The bounded process will still settle if it already exited.
  }
}

export function runBoundedProcess(command, args, options) {
  const {
    cwd,
    env,
    label = "npm command",
    maxBytes = MAX_STREAM_BYTES,
    signal,
    timeoutMs,
  } = options;

  if (signal?.aborted) {
    return Promise.reject(subprocessError(label, "was interrupted"));
  }

  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(command, args, {
        cwd,
        env,
        shell: false,
        windowsHide: true,
      });
    } catch (cause) {
      reject(subprocessError(label, "could not be started", cause));
      return;
    }

    const stdout = [];
    const stderr = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let failure;
    let settled = false;

    const fail = (error) => {
      if (failure || settled) return;
      failure = error;
      terminateProcess(child);
    };

    const collect = (chunks, streamName) => (chunk) => {
      if (failure || settled) return;
      const size = streamName === "stdout" ? stdoutBytes : stderrBytes;
      if (size + chunk.length > maxBytes) {
        fail(subprocessError(label, `${streamName} exceeds ${maxBytes} bytes`));
        return;
      }
      chunks.push(chunk);
      if (streamName === "stdout") stdoutBytes += chunk.length;
      else stderrBytes += chunk.length;
    };

    child.stdout.on("data", collect(stdout, "stdout"));
    child.stderr.on("data", collect(stderr, "stderr"));
    child.stdout.once("error", (cause) => {
      fail(subprocessError(label, "stdout could not be read", cause));
    });
    child.stderr.once("error", (cause) => {
      fail(subprocessError(label, "stderr could not be read", cause));
    });

    const onAbort = () => fail(subprocessError(label, "was interrupted"));
    signal?.addEventListener("abort", onAbort, { once: true });

    const timer = setTimeout(() => {
      fail(subprocessError(label, `timed out after ${timeoutMs} ms`));
    }, timeoutMs);

    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    };

    child.once("error", (cause) => {
      fail(subprocessError(label, "could not be started", cause));
    });
    child.once("close", (code, processSignal) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (failure) {
        reject(failure);
        return;
      }
      resolve({
        code,
        signal: processSignal,
        stdout: Buffer.concat(stdout, stdoutBytes),
        stderr: Buffer.concat(stderr, stderrBytes),
      });
    });
  });
}

function invocation(command, args) {
  if (process.platform === "win32") {
    return {
      command: process.env.ComSpec ?? "cmd.exe",
      args: ["/d", "/s", "/c", command],
    };
  }
  return { command: "npm", args };
}

function environmentWithPackDirectories(environment, cacheDirectory, packDirectory) {
  const result = {};
  for (const [key, value] of Object.entries(environment)) {
    const folded = key.toLowerCase();
    if (folded !== "npm_config_cache" && folded !== "npm_config_pack_destination") {
      result[key] = value;
    }
  }
  result.npm_config_cache = cacheDirectory;
  result.npm_config_pack_destination = packDirectory;
  return result;
}

export function parseNpmVersion(bytes) {
  const text = decodeUtf8(bytes, "npm-version");
  const match = /^(10|11)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\n$/.exec(text);
  if (!match) {
    throw new PackVowError(
      "UNSUPPORTED_NPM_VERSION",
      "npm must report one stable version from major 10 or 11",
    );
  }
  return { major: Number(match[1]), version: text.slice(0, -1) };
}

export function parsePackOutput(bytes) {
  const text = decodeUtf8(bytes, "npm-pack");
  const root = parseStrictJson(text, "npm-pack");
  if (root.type !== "array" || root.items.length !== 1) {
    throw new PackVowError(
      "INVALID_NPM_OUTPUT",
      "npm pack output must contain exactly one package artifact",
    );
  }

  const artifact = root.items[0];
  if (artifact.type !== "object") {
    throw new PackVowError("INVALID_NPM_OUTPUT", "npm pack artifact must be an object");
  }
  const filesMember = artifact.byKey.get("files");
  if (!filesMember || filesMember.value.type !== "array") {
    throw new PackVowError("INVALID_NPM_OUTPUT", "npm pack artifact files must be an array");
  }
  if (filesMember.value.items.length > MAX_FILE_COUNT) {
    throw new PackVowError(
      "INVALID_NPM_OUTPUT",
      `npm pack artifact files must not exceed ${MAX_FILE_COUNT} entries`,
    );
  }

  const files = [];
  const seen = new Set();
  for (const file of filesMember.value.items) {
    if (file.type !== "object") {
      throw new PackVowError("INVALID_NPM_OUTPUT", "npm pack file entry must be an object");
    }
    const pathMember = file.byKey.get("path");
    if (!pathMember || pathMember.value.type !== "string") {
      throw new PackVowError(
        "INVALID_NPM_OUTPUT",
        "npm pack file entry path must be a string",
      );
    }
    const packagePath = validatePackagePath(pathMember.value.value, "npm-pack");
    if (seen.has(packagePath)) {
      throw new PackVowError(
        "INVALID_NPM_OUTPUT",
        "npm pack output contains a duplicate package path",
      );
    }
    seen.add(packagePath);
    files.push(packagePath);
  }
  return sortUtf8(files);
}

export async function runNpmVersion({ cwd, env = process.env, signal } = {}) {
  const specification = invocation(VERSION_COMMAND_WINDOWS, ["--version"]);
  const result = await runBoundedProcess(specification.command, specification.args, {
    cwd,
    env,
    label: "npm --version",
    signal,
    timeoutMs: VERSION_TIMEOUT_MS,
  });
  if (result.code !== 0 || result.signal !== null) {
    throw subprocessError("npm --version", "failed");
  }
  return parseNpmVersion(result.stdout);
}

export async function runNpmPack({
  cacheDirectory,
  cwd,
  env = process.env,
  packDirectory,
  signal,
} = {}) {
  const specification = invocation(PACK_COMMAND_WINDOWS, PACK_ARGUMENTS);
  const childEnvironment = environmentWithPackDirectories(
    env,
    cacheDirectory,
    packDirectory,
  );
  const result = await runBoundedProcess(specification.command, specification.args, {
    cwd,
    env: childEnvironment,
    label: "npm pack",
    signal,
    timeoutMs: PACK_TIMEOUT_MS,
  });
  if (result.code !== 0 || result.signal !== null) {
    throw subprocessError("npm pack", "failed");
  }
  return parsePackOutput(result.stdout);
}
