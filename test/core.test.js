import assert from "node:assert/strict";
import { access, readFile, readdir, stat } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import test from "node:test";

import { checkPackage } from "../src/core.js";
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
