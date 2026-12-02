import { PackVowError } from "./errors.js";

const NUMBER_PATTERN = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const SOURCE_LABELS = new Map([
  ["lock", "lock file"],
  ["package", "package manifest"],
  ["npm-pack", "npm pack output"],
]);

class StrictJsonParser {
  constructor(source, label) {
    this.source = source;
    this.label = label;
    this.index = 0;
  }

  fail() {
    throw new PackVowError("INVALID_JSON", `${this.label} is not valid JSON`);
  }

  skipWhitespace() {
    while (
      this.source[this.index] === " "
      || this.source[this.index] === "\t"
      || this.source[this.index] === "\r"
      || this.source[this.index] === "\n"
    ) {
      this.index += 1;
    }
  }

  parse() {
    if (typeof this.source !== "string") this.fail();
    this.skipWhitespace();
    if (this.index === this.source.length) this.fail();
    const root = this.parseValue();
    this.skipWhitespace();
    if (this.index !== this.source.length) this.fail();
    return root;
  }

  parseValue() {
    const character = this.source[this.index];
    if (character === "{") return this.parseObject();
    if (character === "[") return this.parseArray();
    if (character === '"') return this.parseString();
    if (character === "t") return this.parseLiteral("true", "boolean", true);
    if (character === "f") return this.parseLiteral("false", "boolean", false);
    if (character === "n") return this.parseLiteral("null", "null", null);
    if (character === "-" || (character >= "0" && character <= "9")) {
      return this.parseNumber();
    }
    this.fail();
  }

  parseLiteral(literal, type, value) {
    if (!this.source.startsWith(literal, this.index)) this.fail();
    this.index += literal.length;
    return { type, value };
  }

  parseNumber() {
    const start = this.index;
    NUMBER_PATTERN.lastIndex = start;
    const match = NUMBER_PATTERN.exec(this.source);
    if (!match) this.fail();
    this.index = NUMBER_PATTERN.lastIndex;
    return { type: "number", raw: this.source.slice(start, this.index) };
  }

  parseString() {
    const start = this.index;
    this.index += 1;

    while (this.index < this.source.length) {
      const character = this.source[this.index];
      if (character === '"') {
        this.index += 1;
        try {
          return {
            type: "string",
            value: JSON.parse(this.source.slice(start, this.index)),
          };
        } catch {
          this.fail();
        }
      }

      if (character === "\\") {
        const escape = this.source[this.index + 1];
        if ('"\\/bfnrt'.includes(escape)) {
          this.index += 2;
          continue;
        }
        if (escape === "u") {
          const hex = this.source.slice(this.index + 2, this.index + 6);
          if (hex.length !== 4 || !/^[0-9a-fA-F]{4}$/.test(hex)) this.fail();
          this.index += 6;
          continue;
        }
        this.fail();
      }

      if (character.charCodeAt(0) < 0x20) this.fail();
      this.index += 1;
    }
    this.fail();
  }

  parseObject() {
    const members = [];
    const byKey = new Map();
    this.index += 1;
    this.skipWhitespace();

    if (this.source[this.index] === "}") {
      this.index += 1;
      return { type: "object", members, byKey };
    }

    while (this.index < this.source.length) {
      if (this.source[this.index] !== '"') this.fail();
      const keyNode = this.parseString();
      if (byKey.has(keyNode.value)) {
        throw new PackVowError(
          "DUPLICATE_JSON_MEMBER",
          `${this.label} contains a duplicate object member`,
        );
      }
      this.skipWhitespace();
      if (this.source[this.index] !== ":") this.fail();
      this.index += 1;
      this.skipWhitespace();
      const value = this.parseValue();
      const member = { key: keyNode.value, value };
      members.push(member);
      byKey.set(member.key, member);
      this.skipWhitespace();

      if (this.source[this.index] === "}") {
        this.index += 1;
        return { type: "object", members, byKey };
      }
      if (this.source[this.index] !== ",") this.fail();
      this.index += 1;
      this.skipWhitespace();
    }
    this.fail();
  }

  parseArray() {
    const items = [];
    this.index += 1;
    this.skipWhitespace();

    if (this.source[this.index] === "]") {
      this.index += 1;
      return { type: "array", items };
    }

    while (this.index < this.source.length) {
      items.push(this.parseValue());
      this.skipWhitespace();
      if (this.source[this.index] === "]") {
        this.index += 1;
        return { type: "array", items };
      }
      if (this.source[this.index] !== ",") this.fail();
      this.index += 1;
      this.skipWhitespace();
    }
    this.fail();
  }
}

export function parseStrictJson(source, sourceKind = "input") {
  const label = SOURCE_LABELS.get(sourceKind) ?? "input";
  try {
    return new StrictJsonParser(source, label).parse();
  } catch (error) {
    if (error instanceof PackVowError) throw error;
    throw new PackVowError(
      "INVALID_JSON",
      `${label} could not be parsed safely as JSON`,
      { cause: error },
    );
  }
}
