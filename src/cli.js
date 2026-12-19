import { checkPackage } from "./core.js";
import { PackVowError } from "./errors.js";

export const HELP_TEXT = `Usage:
  packvow check <package-root> --lock <lock-file> [--verify-stability]
  packvow --help
  packvow --version

Compare npm's offline dry-run pack file set with an exact versioned lock.

Exit codes:
  0  Exact match, or help/version was shown.
  1  One or more missing or unexpected package paths.
  2  Invocation, input, npm, lifecycle, I/O, race, cleanup, or limit error.
`;

export const VERSION = "0.1.0";

function invocationError() {
  return new PackVowError(
    "INVALID_INVOCATION",
    "invalid invocation; run packvow --help",
  );
}

export function parseArguments(argv) {
  if (argv.length === 1 && argv[0] === "--help") return { command: "help" };
  if (argv.length === 1 && argv[0] === "--version") return { command: "version" };
  if (
    (argv.length === 4 || argv.length === 5)
    && argv[0] === "check"
    && argv[1].length > 0
    && argv[2] === "--lock"
    && argv[3].length > 0
    && (argv.length === 4 || argv[4] === "--verify-stability")
  ) {
    return {
      command: "check",
      packageRoot: argv[1],
      lockFile: argv[3],
      verifyStability: argv.length === 5,
    };
  }
  throw invocationError();
}

function operationSignal(externalSignal) {
  if (externalSignal) return { signal: externalSignal, interrupt: undefined };

  const controller = new AbortController();
  const interrupt = controller.abort.bind(controller);
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  return { signal: controller.signal, interrupt };
}

export async function run(argv, streams = process, options = {}) {
  let signalHandle;
  try {
    const parsed = parseArguments(argv);
    if (parsed.command === "help") {
      streams.stdout.write(HELP_TEXT);
      return 0;
    }
    if (parsed.command === "version") {
      streams.stdout.write(`packvow ${VERSION}\n`);
      return 0;
    }

    signalHandle = operationSignal(options.signal);
    const result = await checkPackage(parsed.packageRoot, parsed.lockFile, {
      env: options.env,
      signal: signalHandle.signal,
      verifyStability: parsed.verifyStability,
    });
    streams.stdout.write(`${JSON.stringify(result)}\n`);
    return result.missing.length === 0 && result.unexpected.length === 0 ? 0 : 1;
  } catch (error) {
    const message = error instanceof PackVowError ? error.message : "unexpected failure";
    streams.stderr.write(`packvow: ${message}\n`);
    return 2;
  } finally {
    if (signalHandle?.interrupt) {
      process.removeListener("SIGINT", signalHandle.interrupt);
      process.removeListener("SIGTERM", signalHandle.interrupt);
    }
  }
}
