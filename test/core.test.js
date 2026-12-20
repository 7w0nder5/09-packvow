import assert from "node:assert/strict";
import { access, readFile, readdir, stat } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import test from "node:test";

import {
  checkPackage,
  compareFileSets,
  withTemporaryWorkspace,
} from "../src/core.js";
import { PackVowError } from "../src/errors.js";
import {
  fakeEnvironment,
  makeWorkspace,
  readNpmRecords,
  utf8Sort,
} from "./helpers/harness.js";

async function doesNotExist(target) {
  await assert.rejects(() => access(target), (error) => error.code === "ENOENT");
}

async function treeSnapshot(root) {
  const result = [];
  async function visit(directory) {
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name, "en"));
    for (const entry of entries) {
      const target = join(directory, entry.name);
      const name = relative(root, target).replaceAll("\\", "/");
      if (entry.isDirectory()) {
        result.push([name, "directory"]);
        await visit(target);
      } else if (entry.isFile()) {
        result.push([name, "file", (await readFile(target)).toString("base64")]);
      } else {
        result.push([name, "other"]);
      }
    }
  }
  await visit(root);
  return result;
}

test("compareFileSets preserves byte-sorted inputs while reporting both differences", () => {
  const expected = ["A.js", "README.md", "é.js"];
  const actual = ["A.js", "README.txt", "é.js"];

  assert.deepEqual(compareFileSets(expected, actual), {
    missing: ["README.md"],
    unexpected: ["README.txt"],
  });
  assert.deepEqual(expected, ["A.js", "README.md", "é.js"]);
  assert.deepEqual(actual, ["A.js", "README.txt", "é.js"]);
});

test("compareFileSets handles maximum-size sorted inventories without set copies", () => {
  const expected = Array.from(
    { length: 100_000 },
    (_, index) => `file-${index.toString().padStart(6, "0")}.js`,
  );
  const actual = expected.slice(1);
  actual.push("file-extra.js");

  assert.deepEqual(compareFileSets(expected, actual), {
    missing: ["file-000000.js"],
    unexpected: ["file-extra.js"],
  });
});

test("temporary cleanup runs after success and cleanup failure remains visible", async () => {
  const calls = [];
  const lifecycle = {
    async create() {
      calls.push("create");
      return { root: "temporary-root" };
    },
    async remove(root) {
      calls.push(`remove:${root}`);
      throw new PackVowError("TEMPORARY_CLEANUP", "cleanup failed");
    },
  };

  await assert.rejects(
    () => withTemporaryWorkspace(async ({ root }) => {
      calls.push(`operate:${root}`);
      return "result";
    }, lifecycle),
    (error) => error.code === "TEMPORARY_CLEANUP",
  );
  assert.deepEqual(calls, ["create", "operate:temporary-root", "remove:temporary-root"]);
});

test("temporary cleanup cannot hide the primary operation failure", async () => {
  const operationError = new PackVowError("NPM_SUBPROCESS", "npm pack failed");
  const cleanupError = new PackVowError("TEMPORARY_CLEANUP", "cleanup failed");

  await assert.rejects(
    () => withTemporaryWorkspace(async () => {
      throw operationError;
    }, {
      async create() {
        return { root: "temporary-root" };
      },
      async remove() {
        throw cleanupError;
      },
    }),
    (error) => error === operationError,
  );
});

test("checkPackage rejects missing string arguments", async () => {
  for (const args of [[], ["", "lock"], ["root", ""], [1, "lock"], ["root", null]]) {
    await assert.rejects(
      () => checkPackage(...args),
      (error) => error.code === "INVALID_INVOCATION",
    );
  }
});

test("checkPackage reports an exact match with npm 10 or npm 11", async (t) => {
  for (const version of ["10.9.4", "11.19.1"]) {
    await t.test(version, async (subtest) => {
      const workspace = await makeWorkspace(subtest);
      const result = await checkPackage(workspace.packageRoot, workspace.lockPath, {
        env: fakeEnvironment(workspace, { PACKVOW_TEST_NPM_VERSION: version }),
      });
      assert.deepEqual(result, { missing: [], unexpected: [] });
    });
  }
});

test("checkPackage returns byte-sorted missing and unexpected paths", async (t) => {
  const expected = utf8Sort(["A.js", "é.js", "中.js"]);
  const actual = ["中.js", "b.js", "A.js"];
  const workspace = await makeWorkspace(t, { lockFiles: expected });
  const result = await checkPackage(workspace.packageRoot, workspace.lockPath, {
    env: fakeEnvironment(workspace, {
      PACKVOW_TEST_NPM_JSON: JSON.stringify([
        { files: actual.map((path) => ({ path })) },
      ]),
    }),
  });
  assert.deepEqual(result, {
    missing: utf8Sort(["é.js"]),
    unexpected: utf8Sort(["b.js"]),
  });
});

test("checkPackage compares package paths with exact casing", async (t) => {
  const workspace = await makeWorkspace(t, { lockFiles: ["Readme.md"] });
  const result = await checkPackage(workspace.packageRoot, workspace.lockPath, {
    env: fakeEnvironment(workspace, {
      PACKVOW_TEST_NPM_JSON: JSON.stringify([
        { files: [{ path: "README.md" }] },
      ]),
    }),
  });
  assert.deepEqual(result, {
    missing: ["Readme.md"],
    unexpected: ["README.md"],
  });
});

test("checkPackage isolates and removes the temporary cache and pack destination", async (t) => {
  const workspace = await makeWorkspace(t);
  await checkPackage(workspace.packageRoot, workspace.lockPath, {
    env: fakeEnvironment(workspace),
  });
  const packRecord = (await readNpmRecords(workspace)).find(
    ({ args }) => args[0] === "pack",
  );
  assert.ok(packRecord);
  assert.equal((await readNpmRecords(workspace))
    .filter(({ args }) => args[0] === "pack").length, 1);
  assert.equal(dirname(packRecord.cache), dirname(packRecord.packDestination));
  assert.match(dirname(packRecord.cache).replaceAll("\\", "/"), /\/packvow-[^/]+$/);
  await doesNotExist(dirname(packRecord.cache));
});

test("checkPackage removes its temporary workspace after npm failure", async (t) => {
  const workspace = await makeWorkspace(t);
  await assert.rejects(
    () => checkPackage(workspace.packageRoot, workspace.lockPath, {
      env: fakeEnvironment(workspace, { PACKVOW_TEST_NPM_MODE: "nonzero" }),
    }),
    (error) => error.code === "NPM_SUBPROCESS",
  );
  const packRecord = (await readNpmRecords(workspace)).find(
    ({ args }) => args[0] === "pack",
  );
  assert.ok(packRecord);
  await doesNotExist(dirname(packRecord.cache));
});

test("checkPackage rejects and cleans an unexpected dry-run artifact", async (t) => {
  const workspace = await makeWorkspace(t);
  await assert.rejects(
    () => checkPackage(workspace.packageRoot, workspace.lockPath, {
      env: fakeEnvironment(workspace, { PACKVOW_TEST_NPM_MODE: "artifact" }),
    }),
    (error) => error.code === "UNEXPECTED_PACK_ARTIFACT",
  );
  const packRecord = (await readNpmRecords(workspace)).find(
    ({ args }) => args[0] === "pack",
  );
  await doesNotExist(dirname(packRecord.packDestination));
});

test("checkPackage rejects lifecycle keys before invoking npm pack", async (t) => {
  for (const key of ["prepublishOnly", "prepack", "prepare"]) {
    await t.test(key, async (subtest) => {
      const workspace = await makeWorkspace(subtest, {
        packageJson: {
          name: "packvow-fixture",
          version: "1.0.0",
          scripts: { [key]: "node sentinel.js" },
        },
      });
      await assert.rejects(
        () => checkPackage(workspace.packageRoot, workspace.lockPath, {
          env: fakeEnvironment(workspace, {
            PACKVOW_TEST_PACK_MARKER: workspace.markerPath,
          }),
        }),
        (error) => error.code === "PACKAGE_LIFECYCLE_SCRIPT",
      );
      await doesNotExist(workspace.markerPath);
      assert.deepEqual(await readNpmRecords(workspace), []);
    });
  }
});

test("checkPackage leaves a successful package root byte-for-byte unchanged", async (t) => {
  const workspace = await makeWorkspace(t);
  const before = await treeSnapshot(workspace.packageRoot);
  await checkPackage(workspace.packageRoot, workspace.lockPath, {
    env: fakeEnvironment(workspace),
  });
  assert.deepEqual(await treeSnapshot(workspace.packageRoot), before);
  const names = await readdir(workspace.packageRoot);
  assert.equal(names.some((name) => name.endsWith(".tgz")), false);
});

test("checkPackage detects package-root mutation during npm pack", async (t) => {
  const workspace = await makeWorkspace(t);
  await assert.rejects(
    () => checkPackage(workspace.packageRoot, workspace.lockPath, {
      env: fakeEnvironment(workspace, { PACKVOW_TEST_NPM_MODE: "mutate-root" }),
    }),
    (error) => error.code === "PACKAGE_ROOT_CHANGED",
  );
  assert.equal((await stat(join(workspace.packageRoot, "pack-mutated-root"))).isFile(), true);
});

test("checkPackage rejects a file set that changes between dry runs", async (t) => {
  const workspace = await makeWorkspace(t);
  await assert.rejects(
    () => checkPackage(workspace.packageRoot, workspace.lockPath, {
      env: fakeEnvironment(workspace, {
        PACKVOW_TEST_NPM_MODE: "changing-file-set",
        PACKVOW_TEST_SEQUENCE_MARKER: workspace.markerPath,
      }),
      verifyStability: true,
    }),
    (error) => error.code === "PACKAGE_ROOT_CHANGED"
      && error.message === "npm pack file set changed during the stability check",
  );
  const packs = (await readNpmRecords(workspace))
    .filter(({ args }) => args[0] === "pack");
  assert.equal(packs.length, 2);
});

test("checkPackage rejects an npm version change after the pack dry run", async (t) => {
  const workspace = await makeWorkspace(t);
  await assert.rejects(
    () => checkPackage(workspace.packageRoot, workspace.lockPath, {
      env: fakeEnvironment(workspace, {
        PACKVOW_TEST_NPM_VERSION: "11.19.1",
        PACKVOW_TEST_NPM_VERSION_AFTER_PACK: "11.20.0",
        PACKVOW_TEST_PACK_MARKER: workspace.markerPath,
      }),
    }),
    (error) => error.code === "NPM_VERSION_CHANGED"
      && error.message === "npm version changed during the check",
  );
  const records = await readNpmRecords(workspace);
  assert.deepEqual(records.map(({ args }) => args), [
    ["--version"],
    [
      "pack", ".", "--dry-run", "--json", "--ignore-scripts", "--offline",
      "--workspaces=false", "--include-workspace-root=false", "--logs-max=0",
      "--update-notifier=false",
    ],
    ["--version"],
  ]);
});
