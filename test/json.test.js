import assert from "node:assert/strict";
import test from "node:test";

import { parseStrictJson } from "../src/json.js";

test("parseStrictJson preserves exact JSON node types and number spelling", () => {
  const root = parseStrictJson(
    '{"array":[true,false,null,"x",1.0,-2e+3],"object":{}}',
    "lock",
  );
  assert.equal(root.type, "object");
  assert.deepEqual(
    root.byKey.get("array").value.items.map((item) => item.type),
    ["boolean", "boolean", "null", "string", "number", "number"],
  );
  assert.equal(root.byKey.get("array").value.items[4].raw, "1.0");
  assert.equal(root.byKey.get("array").value.items[5].raw, "-2e+3");
  assert.equal(root.byKey.get("object").value.type, "object");
});

test("parseStrictJson rejects duplicate decoded member names at every depth", () => {
  for (const source of [
    '{"a":1,"a":2}',
    '{"a":1,"\\u0061":2}',
    '{"outer":{"x":1,"x":2}}',
  ]) {
    assert.throws(
      () => parseStrictJson(source, "npm-pack"),
      (error) => error.code === "DUPLICATE_JSON_MEMBER",
    );
  }
});

test("parseStrictJson rejects malformed JSON without accepting prefixes", () => {
  for (const source of [
    "",
    "01",
    "+1",
    "1.",
    "true false",
    "[1,]",
    '{"a":1,}',
    '"bad\\xescape"',
    '"line\nbreak"',
    "{",
  ]) {
    assert.throws(
      () => parseStrictJson(source, "package"),
      (error) => error.code === "INVALID_JSON",
    );
  }
});

test("parseStrictJson accepts JSON whitespace and all standard escapes", () => {
  const parsed = parseStrictJson(' \t\r\n["\\\"\\\\\\/\\b\\f\\n\\r\\t\\u4e2d"]\n');
  assert.equal(parsed.type, "array");
  assert.equal(parsed.items[0].value, '"\\/\b\f\n\r\t中');
});
