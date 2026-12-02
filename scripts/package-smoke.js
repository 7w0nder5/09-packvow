import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { HELP_TEXT, VERSION } from "../src/cli.js";
import { parseLock } from "../src/lock.js";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const npmExecPath = process.env.npm_execpath;
assert.equal(typeof npmExecPath, "string", "run package smoke through npm");
assert.notEqual(npmExecPath.length, 0, "run package smoke through npm");

function runNpm(args, cwd, environment) {
  const result = spawnSync(process.execPath, [npmExecPath, ...args], {
    cwd,
    encoding: "utf8",
    env: environment,
    maxBuffer: 32 * 1024 * 1024,
    windowsHide: true,
  });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr);
  return result;
}

function runNode(args, cwd, environment = process.env) {
  const result = spawnSync(process.execPath, args, {
    cwd,
    encoding: "utf8",
    env: environment,
    maxBuffer: 32 * 1024 * 1024,
    windowsHide: true,
  });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr);
  return result;
}

function sortUtf8(values) {
  return [...values].sort((left, right) =>
    Buffer.compare(Buffer.from(left, "utf8"), Buffer.from(right, "utf8")),
  );
}

async function listFiles(directory, base = directory) {
  const result = [];
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) result.push(...await listFiles(target, base));
    else if (entry.isFile()) result.push(path.relative(base, target).replaceAll("\\", "/"));
    else assert.fail(`unexpected installed node type: ${target}`);
  }
  return sortUtf8(result);
}

async function snapshot(directory) {
  const files = await listFiles(directory);
  return Promise.all(files.map(async (file) => [
    file,
    (await readFile(path.join(directory, ...file.split("/")))).toString("base64"),
  ]));
}

const temporaryRoot = await mkdtemp(path.join(tmpdir(), "packvow-package-smoke-"));
try {
  const cacheDirectory = path.join(temporaryRoot, "cache");
  const packDirectory = path.join(temporaryRoot, "pack");
  const installDirectory = path.join(temporaryRoot, "install");
  const fixtureDirectory = path.join(temporaryRoot, "fixture");
  await Promise.all([
    mkdir(cacheDirectory),
    mkdir(packDirectory),
    mkdir(installDirectory),
    mkdir(fixtureDirectory),
  ]);

  const expectedFiles = parseLock(
    await readFile(path.join(root, "packvow.lock.json"), "utf8"),
  );
  const rootTarballsBefore = (await readdir(root)).filter((name) => name.endsWith(".tgz"));
  assert.deepEqual(rootTarballsBefore, []);

  const npmEnvironment = {
    ...process.env,
    npm_config_cache: cacheDirectory,
    npm_config_pack_destination: packDirectory,
  };
  const packed = runNpm([
    "pack",
    ".",
    "--json",
    "--ignore-scripts",
    "--offline",
    "--workspaces=false",
    "--include-workspace-root=false",
    "--logs-max=0",
    "--update-notifier=false",
  ], root, npmEnvironment);
  const packReport = JSON.parse(packed.stdout);
  assert.equal(packReport.length, 1);
  assert.equal(Array.isArray(packReport[0].files), true);
  assert.deepEqual(
    sortUtf8(packReport[0].files.map(({ path: file }) => file)),
    expectedFiles,
  );
  assert.equal(typeof packReport[0].filename, "string");
  assert.notEqual(packReport[0].filename.length, 0);
  assert.deepEqual(await readdir(packDirectory), [packReport[0].filename]);

  const tarball = path.join(packDirectory, packReport[0].filename);
  await writeFile(
    path.join(installDirectory, "package.json"),
    '{"name":"packvow-install-smoke","private":true}\n',
  );
  runNpm([
    "install",
    tarball,
    "--ignore-scripts",
    "--offline",
    "--no-audit",
    "--no-fund",
    "--no-package-lock",
    "--no-save",
    "--logs-max=0",
    "--update-notifier=false",
  ], installDirectory, npmEnvironment);

  const installed = path.join(installDirectory, "node_modules", "packvow");
  assert.deepEqual(await listFiles(installed), expectedFiles);
  const installedBin = path.join(installed, "bin", "packvow.js");
  assert.equal((await readFile(installedBin, "utf8")).startsWith("#!/usr/bin/env node\n"), true);
  assert.equal(runNode([installedBin, "--help"], installDirectory).stdout, HELP_TEXT);
  assert.equal(
    runNode([installedBin, "--version"], installDirectory).stdout,
    `packvow ${VERSION}\n`,
  );

  await writeFile(
    path.join(fixtureDirectory, "package.json"),
    '{"name":"packvow-smoke-fixture","version":"1.0.0","files":["index.js"]}\n',
  );
  await writeFile(path.join(fixtureDirectory, "index.js"), "export const value = 1;\n");
  const fixtureLock = path.join(temporaryRoot, "fixture.lock.json");
  await writeFile(
    fixtureLock,
    '{"schemaVersion":1,"files":["index.js","package.json"]}\n',
  );
  const fixtureBefore = await snapshot(fixtureDirectory);
  const checked = runNode(
    [installedBin, "check", fixtureDirectory, "--lock", fixtureLock],
    installDirectory,
    npmEnvironment,
  );
  assert.equal(checked.stdout, '{"missing":[],"unexpected":[]}\n');
  assert.equal(checked.stderr, "");
  assert.deepEqual(await snapshot(fixtureDirectory), fixtureBefore);
  assert.equal((await readdir(fixtureDirectory)).some((name) => name.endsWith(".tgz")), false);
  assert.deepEqual(
    (await readdir(root)).filter((name) => name.endsWith(".tgz")),
    [],
  );
} finally {
  await rm(temporaryRoot, { recursive: true, force: true });
}

process.stdout.write("PackVow package smoke passed.\n");
