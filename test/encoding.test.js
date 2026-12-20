import assert from "node:assert/strict";
import test from "node:test";

import { compareUtf8, decodeUtf8 } from "../src/encoding.js";

test("decodeUtf8 accepts valid UTF-8 without changing text", () => {
  const text = "ASCII / 中文 / é";
  assert.equal(decodeUtf8(Buffer.from(text), "lock"), text);
  assert.equal(decodeUtf8(Buffer.alloc(0), "package"), "");
});

test("decodeUtf8 rejects a leading BOM for every public source", () => {
  for (const source of ["lock", "package", "npm-version", "npm-pack"]) {
    assert.throws(
      () => decodeUtf8(Buffer.from([0xef, 0xbb, 0xbf, 0x7b, 0x7d]), source),
      (error) => error.code === "UTF8_BOM",
    );
  }
});

test("decodeUtf8 rejects malformed UTF-8", () => {
  assert.throws(
    () => decodeUtf8(Buffer.from([0xc3, 0x28]), "npm-pack"),
    (error) => error.code === "INVALID_UTF8",
  );
});

test("compareUtf8 compares encoded bytes rather than locale order", () => {
  const values = ["é", "z", "中", "A"];
  const actual = [...values].sort(compareUtf8);
  const expected = [...values].sort((left, right) =>
    Buffer.compare(Buffer.from(left), Buffer.from(right)),
  );
  assert.deepEqual(actual, expected);
});

test("mixed package paths follow byte order across the surrogate range", () => {
  const names = [
    "a", "a/b", "中", "é", "e\u0301", "\ud7ff", "\ue000", "\uffff",
    "\u{10000}", "😀", "😁", "😀/a", "😀/中", "\u{10ffff}", "\ud800", "\ufffd",
  ];
  for (const left of names) {
    for (const right of names) {
      const expected = Buffer.compare(Buffer.from(left), Buffer.from(right));
      assert.equal(compareUtf8(left, right), expected);
    }
  }
});
