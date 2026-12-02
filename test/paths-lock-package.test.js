import assert from "node:assert/strict";
import test from "node:test";

import { parseLock } from "../src/lock.js";
import { parsePackageManifest } from "../src/package.js";
import { sortUtf8, validatePackagePath } from "../src/paths.js";

const lock = (files, schemaVersion = "1") =>
  `{"schemaVersion":${schemaVersion},"files":${JSON.stringify(files)}}`;

test("validatePackagePath accepts exact forward-slash relative paths", () => {
  for (const value of ["package.json", "src/cli.js", "空 格/é.js", ".hidden"]) {
    assert.equal(validatePackagePath(value), value);
  }
});

test("validatePackagePath rejects unsafe or structurally ambiguous paths", () => {
  for (const value of [
    "",
    "/absolute",
    "C:/absolute",
    "c:relative",
    "dir\\file",
    "dir//file",
    "./file",
    "dir/./file",
    "../file",
    "dir/../file",
    "file\0name",
    "\ud800",
  ]) {
    assert.throws(
      () => validatePackagePath(value, "lock"),
      (error) => error.code === "INVALID_PACKAGE_PATH",
      JSON.stringify(value),
    );
  }
});

test("sortUtf8 returns a byte-sorted copy", () => {
  const input = ["中", "a", "é", "A"];
  const expected = [...input].sort((left, right) =>
    Buffer.compare(Buffer.from(left), Buffer.from(right)),
  );
  assert.deepEqual(sortUtf8(input), expected);
  assert.deepEqual(input, ["中", "a", "é", "A"]);
});

test("parseLock accepts only the frozen schema and UTF-8 byte order", () => {
  const files = sortUtf8(["中.js", "a.js", "é.js", "A.js"]);
  assert.deepEqual(parseLock(lock(files)), files);
  assert.deepEqual(parseLock('{"files":[],"schemaVersion":1}'), []);
});

test("parseLock rejects schema changes and non-string file entries", () => {
  for (const source of [
    "[]",
    '{"schemaVersion":1}',
    '{"schemaVersion":1,"files":[],"extra":true}',
    '{"schemaVersion":1,"schemaVersion":1,"files":[]}',
    lock([], "1.0"),
    lock([], "1e0"),
    '{"schemaVersion":"1","files":[]}',
    '{"schemaVersion":1,"files":{}}',
    '{"schemaVersion":1,"files":[1]}',
  ]) {
    assert.throws(() => parseLock(source), (error) =>
      error.code === "INVALID_LOCK" || error.code === "DUPLICATE_JSON_MEMBER");
  }
});

test("parseLock rejects duplicates, non-byte order, and invalid paths", () => {
  for (const files of [
    ["a", "a"],
    ["b", "a"],
    ["safe", "../escape"],
  ]) {
    assert.throws(() => parseLock(lock(files)));
  }
});

test("parseLock enforces the exact maximum entry count", () => {
  const files = Array.from({ length: 100_001 }, (_, index) =>
    index.toString().padStart(6, "0"));
  assert.throws(
    () => parseLock(lock(files)),
    (error) => error.code === "INVALID_LOCK",
  );
});

test("parsePackageManifest allows no scripts and non-pack lifecycle scripts", () => {
  assert.equal(parsePackageManifest("{}"), undefined);
  assert.equal(parsePackageManifest('{"scripts":{}}'), undefined);
  assert.equal(
    parsePackageManifest('{"scripts":{"postpack":"node done.js","prepublish":"node old.js"}}'),
    undefined,
  );
  assert.equal(parsePackageManifest('{"scripts":{"Prepare":"case-sensitive"}}'), undefined);
});

test("parsePackageManifest rejects each pre-pack lifecycle key", () => {
  for (const key of ["prepublishOnly", "prepack", "prepare"]) {
    assert.throws(
      () => parsePackageManifest(`{"scripts":{"${key}":"node sentinel.js"}}`),
      (error) => error.code === "PACKAGE_LIFECYCLE_SCRIPT",
    );
  }
});

test("parsePackageManifest rejects invalid shape and duplicate members", () => {
  assert.throws(
    () => parsePackageManifest("[]"),
    (error) => error.code === "INVALID_PACKAGE",
  );
  assert.throws(
    () => parsePackageManifest('{"scripts":null}'),
    (error) => error.code === "INVALID_PACKAGE",
  );
  assert.throws(
    () => parsePackageManifest('{"scripts":{},"scripts":{}}'),
    (error) => error.code === "DUPLICATE_JSON_MEMBER",
  );
});
