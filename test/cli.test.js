import assert from "node:assert/strict";
import test from "node:test";

import { HELP_TEXT, VERSION, parseArguments, run } from "../src/cli.js";
import {
  assertContractError,
  checkArgs,
  fakeEnvironment,
  makeWorkspace,
  runCli,
} from "./helpers/harness.js";

const EXPECTED_HELP = `Usage:
  packvow check <package-root> --lock <lock-file>
  packvow --help
  packvow --version

Compare npm's offline dry-run pack file set with an exact versioned lock.

Exit codes:
  0  Exact match, or help/version was shown.
  1  One or more missing or unexpected package paths.
  2  Invocation, input, npm, lifecycle, I/O, race, cleanup, or limit error.
`;

function memoryStreams() {
  let stdout = "";
  let stderr = "";
  return {
    streams: {
      stdout: { write(value) { stdout += value; } },
      stderr: { write(value) { stderr += value; } },
    },
    output() { return { stdout, stderr }; },
  };
}

test("CLI help and version constants are byte-exact", () => {
  assert.equal(HELP_TEXT, EXPECTED_HELP);
  assert.equal(VERSION, "0.1.0");
  assert.equal(Buffer.from(HELP_TEXT).at(-1), 0x0a);
});

test("parseArguments accepts only the three frozen invocations", () => {
  assert.deepEqual(parseArguments(["--help"]), { command: "help" });
  assert.deepEqual(parseArguments(["--version"]), { command: "version" });
  assert.deepEqual(parseArguments(["check", "root", "--lock", "lock.json"]), {
    command: "check",
    packageRoot: "root",
    lockFile: "lock.json",
  });
});

test("parseArguments rejects every alternate spelling or position", () => {
  for (const argv of [
    [],
    ["help"],
    ["--help", "extra"],
    ["-h"],
    ["--version", "extra"],
    ["check"],
    ["check", "", "--lock", "lock.json"],
    ["check", "root", "--lock", ""],
    ["check", "root", "lock.json", "--lock"],
    ["check", "root", "--LOCK", "lock.json"],
    ["CHECK", "root", "--lock", "lock.json"],
  ]) {
    assert.throws(
      () => parseArguments(argv),
      (error) => error.code === "INVALID_INVOCATION",
      JSON.stringify(argv),
    );
  }
});

test("run writes exact help and version output with exit 0", async () => {
  const help = memoryStreams();
  assert.equal(await run(["--help"], help.streams), 0);
  assert.deepEqual(help.output(), { stdout: EXPECTED_HELP, stderr: "" });

  const version = memoryStreams();
  assert.equal(await run(["--version"], version.streams), 0);
  assert.deepEqual(version.output(), { stdout: "packvow 0.1.0\n", stderr: "" });
});

test("run returns 0 for a match and 1 for an exact set difference", async (t) => {
  const matching = await makeWorkspace(t);
  const matchStreams = memoryStreams();
  assert.equal(await run(checkArgs(matching), matchStreams.streams, {
    env: fakeEnvironment(matching),
  }), 0);
  assert.deepEqual(matchStreams.output(), {
    stdout: '{"missing":[],"unexpected":[]}\n',
    stderr: "",
  });

  const differing = await makeWorkspace(t, { lockFiles: ["expected.js"] });
  const differenceStreams = memoryStreams();
  assert.equal(await run(checkArgs(differing), differenceStreams.streams, {
    env: fakeEnvironment(differing),
  }), 1);
  assert.deepEqual(differenceStreams.output(), {
    stdout: '{"missing":["expected.js"],"unexpected":["package.json"]}\n',
    stderr: "",
  });
});

test("run returns 2 with an exact diagnostic channel for invocation and npm errors", async (t) => {
  const invocation = memoryStreams();
  assert.equal(await run([], invocation.streams), 2);
  assert.deepEqual(invocation.output(), {
    stdout: "",
    stderr: "packvow: invalid invocation; run packvow --help\n",
  });

  const workspace = await makeWorkspace(t);
  const npm = memoryStreams();
  assert.equal(await run(checkArgs(workspace), npm.streams, {
    env: fakeEnvironment(workspace, { PACKVOW_TEST_NPM_VERSION: "12.0.0" }),
  }), 2);
  assert.deepEqual(npm.output(), {
    stdout: "",
    stderr: "packvow: npm must report one stable version from major 10 or 11\n",
  });
});

test("published bin entry performs all three invocations", async (t) => {
  const help = runCli(["--help"]);
  assert.equal(help.status, 0, help.stderr);
  assert.equal(help.stdout, EXPECTED_HELP);
  assert.equal(help.stderr, "");

  const version = runCli(["--version"]);
  assert.equal(version.status, 0, version.stderr);
  assert.equal(version.stdout, "packvow 0.1.0\n");
  assert.equal(version.stderr, "");

  const workspace = await makeWorkspace(t);
  const check = runCli(checkArgs(workspace), {
    env: fakeEnvironment(workspace),
  });
  assert.equal(check.status, 0, check.stderr);
  assert.equal(check.stdout, '{"missing":[],"unexpected":[]}\n');
  assert.equal(check.stderr, "");
});

test("published bin entry preserves fixed exit codes 1 and 2", async (t) => {
  const differing = await makeWorkspace(t, { lockFiles: [] });
  const difference = runCli(checkArgs(differing), {
    env: fakeEnvironment(differing),
  });
  assert.equal(difference.status, 1, difference.stderr);
  assert.equal(difference.stdout, '{"missing":[],"unexpected":["package.json"]}\n');
  assert.equal(difference.stderr, "");

  const invalid = runCli([]);
  assertContractError(invalid);
  assert.equal(invalid.stderr, "packvow: invalid invocation; run packvow --help\n");
});
