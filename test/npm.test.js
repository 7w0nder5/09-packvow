import assert from "node:assert/strict";
import { mkdir, stat } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";

import {
  MAX_STREAM_BYTES,
  PACK_TIMEOUT_MS,
  VERSION_TIMEOUT_MS,
  parseNpmVersion,
  parsePackOutput,
  runBoundedProcess,
  runNpmPack,
  runNpmVersion,
} from "../src/npm.js";
import {
  fakeEnvironment,
  makeWorkspace,
  readNpmRecords,
  utf8Sort,
} from "./helpers/harness.js";

test("npm limits are frozen", () => {
  assert.equal(MAX_STREAM_BYTES, 16_777_216);
  assert.equal(VERSION_TIMEOUT_MS, 10_000);
  assert.equal(PACK_TIMEOUT_MS, 60_000);
});

test("parseNpmVersion accepts stable npm 10 and 11 ASCII versions with one LF", () => {
  assert.deepEqual(parseNpmVersion(Buffer.from("10.0.0\n")), {
    major: 10,
    version: "10.0.0",
  });
  assert.deepEqual(parseNpmVersion(Buffer.from("11.19.1\n")), {
    major: 11,
    version: "11.19.1",
  });
});

test("parseNpmVersion rejects every non-frozen spelling", () => {
  for (const value of [
    "9.9.9\n",
    "12.0.0\n",
    "11.01.0\n",
    "11.0.00\n",
    "11.0.0",
    "11.0.0\r\n",
    "11.0.0\n\n",
    " 11.0.0\n",
    "11.0.0-beta.1\n",
    "１１.０.０\n",
  ]) {
    assert.throws(
      () => parseNpmVersion(Buffer.from(value)),
      (error) => error.code === "UNSUPPORTED_NPM_VERSION",
      JSON.stringify(value),
    );
  }
  assert.throws(
    () => parseNpmVersion(Buffer.from([0xef, 0xbb, 0xbf, 0x31, 0x31, 0x0a])),
    (error) => error.code === "UTF8_BOM",
  );
  assert.throws(
    () => parseNpmVersion(Buffer.from([0xc3, 0x28])),
    (error) => error.code === "INVALID_UTF8",
  );
});

test("parsePackOutput accepts one artifact, ignores metadata, and byte-sorts paths", () => {
  const source = JSON.stringify([
    {
      name: "fixture",
      version: "1.0.0",
      files: [
        { path: "中.js", size: 1, mode: 420 },
        { path: "A.js", futureMetadata: { safeToIgnore: true } },
        { path: "é.js" },
      ],
      entryCount: 3,
      futureArtifactMetadata: true,
    },
  ]);
  assert.deepEqual(
    parsePackOutput(Buffer.from(source)),
    utf8Sort(["中.js", "A.js", "é.js"]),
  );
});

test("parsePackOutput requires exactly one artifact and files[*].path strings", () => {
  const invalid = [
    ["{}", "INVALID_NPM_OUTPUT"],
    ["[]", "INVALID_NPM_OUTPUT"],
    ["[{\"files\":[]},{\"files\":[]}]", "INVALID_NPM_OUTPUT"],
    ["[null]", "INVALID_NPM_OUTPUT"],
    ["[{}]", "INVALID_NPM_OUTPUT"],
    ["[{\"files\":{}}]", "INVALID_NPM_OUTPUT"],
    ["[{\"files\":[null]}]", "INVALID_NPM_OUTPUT"],
    ["[{\"files\":[{}]}]", "INVALID_NPM_OUTPUT"],
    ["[{\"files\":[{\"path\":1}]}]", "INVALID_NPM_OUTPUT"],
    ["[{\"files\":[{\"path\":\"a\"},{\"path\":\"a\"}]}]", "INVALID_NPM_OUTPUT"],
    ["[{\"files\":[{\"path\":\"../escape\"}]}]", "INVALID_PACKAGE_PATH"],
  ];
  for (const [source, code] of invalid) {
    assert.throws(
      () => parsePackOutput(Buffer.from(source)),
      (error) => error.code === code,
      source,
    );
  }
});

test("parsePackOutput applies strict JSON duplicate-member rules", () => {
  for (const source of [
    '[{"files":[],"files":[]}]',
    '[{"files":[{"path":"a","path":"b"}]}]',
  ]) {
    assert.throws(
      () => parsePackOutput(Buffer.from(source)),
      (error) => error.code === "DUPLICATE_JSON_MEMBER",
    );
  }
});

test("runBoundedProcess returns both bounded streams and the exact status", async () => {
  const result = await runBoundedProcess(
    process.execPath,
    ["-e", 'process.stdout.write("out"); process.stderr.write("err")'],
    { timeoutMs: 5_000 },
  );
  assert.equal(result.code, 0);
  assert.equal(result.signal, null);
  assert.equal(result.stdout.toString(), "out");
  assert.equal(result.stderr.toString(), "err");
});

test("runBoundedProcess enforces stdout and stderr limits independently", async () => {
  await assert.rejects(
    () => runBoundedProcess(
      process.execPath,
      ["-e", "process.stdout.write(Buffer.alloc(65))"],
      { label: "limit fixture", maxBytes: 64, timeoutMs: 5_000 },
    ),
    (error) => error.code === "NPM_SUBPROCESS" && /stdout exceeds 64 bytes/.test(error.message),
  );
  await assert.rejects(
    () => runBoundedProcess(
      process.execPath,
      ["-e", "process.stderr.write(Buffer.alloc(65))"],
      { label: "limit fixture", maxBytes: 64, timeoutMs: 5_000 },
    ),
    (error) => error.code === "NPM_SUBPROCESS" && /stderr exceeds 64 bytes/.test(error.message),
  );
});

test("runBoundedProcess terminates on timeout and interruption", async () => {
  await assert.rejects(
    () => runBoundedProcess(
      process.execPath,
      ["-e", "setInterval(() => {}, 1000)"],
      { label: "timeout fixture", timeoutMs: 25 },
    ),
    (error) => error.code === "NPM_SUBPROCESS" && /timed out after 25 ms/.test(error.message),
  );

  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    () => runBoundedProcess(process.execPath, ["--version"], {
      signal: controller.signal,
      timeoutMs: 5_000,
    }),
    (error) => error.code === "NPM_SUBPROCESS" && /interrupted/.test(error.message),
  );
});

test("runNpmVersion and runNpmPack use the fixed npm boundary", async (t) => {
  const workspace = await makeWorkspace(t);
  const cacheDirectory = join(workspace.directory, "cache");
  const packDirectory = join(workspace.directory, "pack");
  await Promise.all([mkdir(cacheDirectory), mkdir(packDirectory)]);
  const env = fakeEnvironment(workspace, {
    NPM_CONFIG_CACHE: "must-be-replaced",
    NPM_CONFIG_PACK_DESTINATION: "must-be-replaced",
    PACKVOW_TEST_NPM_JSON: JSON.stringify([
      { files: [{ path: "é.js" }, { path: "package.json" }] },
    ]),
  });

  assert.deepEqual(await runNpmVersion({ cwd: workspace.packageRoot, env }), {
    major: 11,
    version: "11.19.1",
  });
  assert.deepEqual(
    await runNpmPack({
      cacheDirectory,
      cwd: workspace.packageRoot,
      env,
      packDirectory,
    }),
    utf8Sort(["é.js", "package.json"]),
  );

  const records = await readNpmRecords(workspace);
  assert.deepEqual(records[0].args, ["--version"]);
  assert.deepEqual(records[1].args, [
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
  ]);
  const [recordedCwd, packageRoot] = await Promise.all([
    stat(records[1].cwd, { bigint: true }),
    stat(workspace.packageRoot, { bigint: true }),
  ]);
  assert.deepEqual(
    [recordedCwd.dev, recordedCwd.ino],
    [packageRoot.dev, packageRoot.ino],
  );
  assert.equal(records[1].cache, cacheDirectory);
  assert.equal(records[1].packDestination, packDirectory);
  assert.equal(records[1].args.some((argument) => argument.includes(workspace.packageRoot)), false);
});

test("runNpmVersion rejects npm 12 and runNpmPack rejects subprocess failure", async (t) => {
  const workspace = await makeWorkspace(t);
  await assert.rejects(
    () => runNpmVersion({
      cwd: workspace.packageRoot,
      env: fakeEnvironment(workspace, { PACKVOW_TEST_NPM_VERSION: "12.0.0" }),
    }),
    (error) => error.code === "UNSUPPORTED_NPM_VERSION",
  );

  const cacheDirectory = join(workspace.directory, "cache");
  const packDirectory = join(workspace.directory, "pack");
  await Promise.all([mkdir(cacheDirectory), mkdir(packDirectory)]);
  await assert.rejects(
    () => runNpmPack({
      cacheDirectory,
      cwd: workspace.packageRoot,
      env: fakeEnvironment(workspace, { PACKVOW_TEST_NPM_MODE: "nonzero" }),
      packDirectory,
    }),
    (error) => error.code === "NPM_SUBPROCESS",
  );
});
