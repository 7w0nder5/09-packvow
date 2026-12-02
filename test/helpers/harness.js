import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, delimiter, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const testDirectory = dirname(dirname(fileURLToPath(import.meta.url)));
export const projectRoot = dirname(testDirectory);
export const packageJsonPath = join(projectRoot, "package.json");
const packageJson = JSON.parse(await readFile(packageJsonPath, "utf8"));
export const cliPath = resolve(projectRoot, packageJson.bin.packvow);
export const fakeNpmPath = join(testDirectory, "helpers", "fake-npm.js");

export const utf8Sort = (values) =>
  [...values].sort((left, right) =>
    Buffer.compare(Buffer.from(left, "utf8"), Buffer.from(right, "utf8")),
  );

export const lockJson = (files) =>
  `${JSON.stringify({ schemaVersion: 1, files: utf8Sort(files) }, null, 2)}\n`;

export async function makeWorkspace(test, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), "packvow-test-"));
  const packageRoot = join(directory, "package");
  const fakeBin = join(directory, "fake-bin");
  const lockPath = join(directory, "packvow.lock.json");
  const recordPath = join(directory, "npm-record.jsonl");
  const markerPath = join(directory, "npm-pack.marker");

  await mkdir(packageRoot);
  await mkdir(fakeBin);
  await writeFile(
    join(packageRoot, "package.json"),
    `${JSON.stringify(
      options.packageJson ?? { name: "packvow-fixture", version: "1.0.0" },
      null,
      2,
    )}\n`,
  );
  await writeFile(lockPath, options.lockRaw ?? lockJson(options.lockFiles ?? ["package.json"]));

  if (process.platform === "win32") {
    await writeFile(
      join(fakeBin, "npm.cmd"),
      '@echo off\r\n"%PACKVOW_TEST_NODE%" "%PACKVOW_TEST_FAKE_NPM%" %*\r\n',
    );
  } else {
    const executable = join(fakeBin, "npm");
    await writeFile(
      executable,
      '#!/bin/sh\nexec "$PACKVOW_TEST_NODE" "$PACKVOW_TEST_FAKE_NPM" "$@"\n',
    );
    await chmod(executable, 0o755);
  }

  test.after(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  return { directory, fakeBin, lockPath, markerPath, packageRoot, recordPath };
}

export function fakeEnvironment(workspace, overrides = {}) {
  const environment = {
    ...process.env,
    PATH: `${workspace.fakeBin}${delimiter}${process.env.PATH ?? ""}`,
    PACKVOW_TEST_FAKE_NPM: fakeNpmPath,
    PACKVOW_TEST_NODE: process.execPath,
    PACKVOW_TEST_NPM_RECORD: workspace.recordPath,
    PACKVOW_TEST_NPM_VERSION: "11.19.1",
    ...overrides,
  };

  delete environment.npm_execpath;
  delete environment.npm_node_execpath;
  return environment;
}

export function runCli(args, options = {}) {
  return spawnSync(process.execPath, [cliPath, ...args], {
    cwd: options.cwd ?? projectRoot,
    encoding: "utf8",
    env: options.env ?? process.env,
    timeout: options.timeout ?? 15_000,
    windowsHide: true,
  });
}

export function checkArgs(workspace) {
  return ["check", workspace.packageRoot, "--lock", workspace.lockPath];
}

export async function readNpmRecords(workspace) {
  let raw;
  try {
    raw = await readFile(workspace.recordPath, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  return raw
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

export function assertContractError(result) {
  assert.equal(result.status, 2, result.stderr);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /^packvow: .+\n$/s);
}
