import { appendFileSync, existsSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const recordPath = process.env.PACKVOW_TEST_NPM_RECORD;

if (recordPath) {
  appendFileSync(recordPath, `${JSON.stringify({
    args,
    cache: process.env.npm_config_cache ?? null,
    cwd: process.cwd(),
    packDestination: process.env.npm_config_pack_destination ?? null,
  })}\n`);
}

if (args.length === 1 && args[0] === "--version") {
  const afterPack = process.env.PACKVOW_TEST_PACK_MARKER
    && existsSync(process.env.PACKVOW_TEST_PACK_MARKER);
  const version = afterPack
    ? process.env.PACKVOW_TEST_NPM_VERSION_AFTER_PACK
    : undefined;
  process.stdout.write(`${version ?? process.env.PACKVOW_TEST_NPM_VERSION ?? "11.19.1"}\n`);
  process.exit(0);
}

if (args[0] !== "pack") {
  process.stderr.write("fake-npm: unexpected invocation\n");
  process.exit(64);
}

if (process.env.PACKVOW_TEST_PACK_MARKER) {
  writeFileSync(process.env.PACKVOW_TEST_PACK_MARKER, "pack invoked\n");
}

switch (process.env.PACKVOW_TEST_NPM_MODE ?? "json") {
  case "nonzero":
    process.stderr.write("fake-npm failure\n");
    process.exit(9);
    break;
  case "invalid-utf8":
    process.stdout.write(Buffer.from([0xc3, 0x28]));
    break;
  case "stdout-overflow":
    process.stdout.write("[");
    process.stdout.write(Buffer.alloc(16 * 1024 * 1024 + 1, 0x20));
    process.stdout.write('{"files":[{"path":"package.json"}]}]\n');
    break;
  case "stderr-overflow":
    process.stderr.write(Buffer.alloc(16 * 1024 * 1024 + 1, 0x78));
    process.stdout.write('[{"files":[{"path":"package.json"}]}]\n');
    break;
  case "hang":
    setInterval(() => {}, 1_000);
    break;
  case "artifact":
    writeFileSync(
      `${process.env.npm_config_pack_destination}/unexpected.tgz`,
      "not a tarball\n",
    );
    process.stdout.write('[{"files":[{"path":"package.json"}]}]\n');
    break;
  case "mutate-root":
    writeFileSync("pack-mutated-root", "changed\n");
    process.stdout.write('[{"files":[{"path":"package.json"}]}]\n');
    break;
  case "changing-file-set": {
    const marker = process.env.PACKVOW_TEST_SEQUENCE_MARKER;
    const first = !existsSync(marker);
    writeFileSync(marker, "pack invoked\n");
    process.stdout.write(first
      ? '[{"files":[{"path":"package.json"}]}]\n'
      : '[{"files":[{"path":"README.md"},{"path":"package.json"}]}]\n');
    break;
  }
  case "json":
    process.stdout.write(
      `${process.env.PACKVOW_TEST_NPM_JSON ?? '[{"files":[{"path":"package.json"}]}]'}\n`,
    );
    break;
  default:
    process.stderr.write("fake-npm: unknown mode\n");
    process.exit(64);
}
