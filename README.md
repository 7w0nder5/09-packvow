# PackVow · Check what npm would ship

After changing `.npmignore` or the `files` list in `package.json`, check for missing build output and unexpected files. PackVow compares the paths from an offline npm pack dry run with an approved list. It never publishes a package or writes a tarball.

[简体中文](README.zh-CN.md)

## Check PackVow against its own inventory

Use Node.js 22.21.0 or newer with npm 10 or 11. The repository includes [packvow.lock.json](packvow.lock.json). Empty `missing` and `unexpected` arrays mean the paths agree. File contents are outside this check.

```sh
node ./bin/packvow.js check . --lock ./packvow.lock.json
```

Run `npm run demo` from the source tree to reproduce a stable but incorrect inventory. Two dry runs of a temporary private package both omit `dist/index.js` and include `dist/debug.txt`. The check exits `1`. The demo corrects the files, verifies that the same check now exits `0` and removes the temporary files. CI runs this end-to-end rehearsal on every supported operating system and Node.js version, so the documented transcript is exercised rather than copied from a past run:

```text
before repair  [1]  {"missing":["dist/index.js"],"unexpected":["dist/debug.txt"]}
after repair   [0]  {"missing":[],"unexpected":[]}
```

## When two dry runs disagree

Use `--verify-stability` to run the dry run twice. Exit `2` on inconsistent path sets means the build needs to settle. Review `missing` and `unexpected` on stable output before editing the approved list.

[Approved paths](packvow.lock.json) · [npm adapter](src/npm.js) · [Lock reader](src/lock.js) · [Tests](test/core.test.js)

## Commands

The accepted command forms are exactly:

```text
packvow check <package-root> --lock <lock-file>
packvow check <package-root> --lock <lock-file> --verify-stability
packvow --help
packvow --version
```

`<package-root>` is the local package npm examines. `<lock-file>` is the approved path set. PackVow supports npm major 10 and 11 and rejects npm major 12 rather than guessing how to interpret a changed output contract.

The default check runs one npm dry run. Add `--verify-stability` in CI when the package tree may be changing: PackVow runs the same dry run twice and returns status `2` if the two path sets differ. This extra check roughly doubles npm pack work, so it remains opt-in.

`packvow --version` writes `packvow 0.1.0` followed by one LF. Help and version return status `0`; other missing, reordered, combined, or additional arguments return status `2`.

## Lock contract

A lock is strict UTF-8 without a byte-order mark and strict JSON with duplicate object members rejected. Its top-level object has exactly two members: `schemaVersion` and `files`.

The smallest valid lock is:

```json
{"schemaVersion":1,"files":[]}
```

The contract is exact:

- The raw JSON number token for `schemaVersion` is exactly `1`. Forms such as `1.0` and `1e0` are rejected.
- `files` contains from 0 through 100,000 strings.
- Every string must satisfy the path grammar below.
- The strings are in strictly increasing raw UTF-8 byte order. This also excludes duplicates.
- Every string is compared exactly with an npm `files[*].path` value.

Every lock path and every npm path must be a non-empty string of complete Unicode scalar values. A path:

- contains no NUL;
- uses `/` as its separator;
- does not begin with `/`;
- contains no backslash;
- does not begin with an ASCII drive prefix matching `^[A-Za-z]:`;
- has no empty, `.`, or `..` segment when split on `/`.

Glob characters have no special meaning and remain ordinary path characters. PackVow does not fold case, normalize Unicode, convert separators, percent-decode, clean path segments, or otherwise rewrite a path.

Lock paths must already be in strictly increasing raw UTF-8 byte order. PackVow validates npm paths against the same grammar, rejects duplicates, and sorts them by raw UTF-8 bytes before comparison.

The lock is an approval record, not an instruction to npm. PackVow does not create or update it.

## Fixed npm protocol

Before and after the pack request, PackVow runs `npm --version` on POSIX or `npm.cmd --version` on Windows. Both results must be the same. Standard output must be strict UTF-8 without a byte-order mark and exactly one stable `10.x.y` or `11.x.y` version followed by LF. Each version check times out after 10,000 ms. npm 12, prerelease/build forms, extra output, a version change during the check, and any other shape are rejected.

The pack request runs with the package root as its working directory and times out after 60,000 ms. On POSIX systems, the command tokens are exactly:

```text
npm pack . --dry-run --json --ignore-scripts --offline --workspaces=false --include-workspace-root=false --logs-max=0 --update-notifier=false
```

On Windows, the fixed logical npm command changes only the executable token:

```text
npm.cmd pack . --dry-run --json --ignore-scripts --offline --workspaces=false --include-workspace-root=false --logs-max=0 --update-notifier=false
```

No user-supplied path appears in the Windows command tokens. In particular, PackVow does not pass `--cache` or `--pack-destination` path arguments. Instead, it creates one exclusive operating-system temporary root whose name begins with `packvow-`, then supplies:

- `npm_config_cache=<temporary-root>/cache`
- `npm_config_pack_destination=<temporary-root>/pack`

PackVow attempts to remove the temporary root after normal completion and handled failure. A cleanup failure after successful work becomes the reported operational error. If npm work and cleanup both fail, the npm failure remains the primary diagnostic. Either cleanup failure or forceful termination can leave the temporary root behind.

The fixed flags make the npm request offline, disable scripts, disable workspace selection, suppress npm logs, and disable npm's update notifier. PackVow also examines the package's `scripts` member before invoking the pack request:

- if `scripts` exists, it must be a non-array object;
- an own property named exactly `prepublishOnly`, `prepack`, or `prepare` is rejected solely because it exists, regardless of its value.

`prepack` and `prepare` can run before npm packs a package. `prepublishOnly` runs during publish and can make publish behavior diverge from a pack check. PackVow therefore refuses all three in addition to passing `--ignore-scripts`. See npm's [lifecycle script documentation](https://docs.npmjs.com/cli/v11/using-npm/scripts/).

## Accepted npm output

For npm 10 and 11, standard output must decode as strict UTF-8 without a byte-order mark and parse as strict JSON with duplicate object members rejected. Its exact required structure is:

1. the top level is an array of length one;
2. the sole artifact is an object with an own `files` array;
3. every `files` item is an object with an own string `path`.

The `files` array can contain at most 100,000 entries. Additional uniquely named npm metadata is ignored after strict parsing. PackVow does not reinterpret another top-level form, infer another field name, or fall back to text parsing. Invalid UTF-8, invalid JSON, duplicate object members, a different required shape, duplicate paths, or a path outside the lock path contract is an operational error.

## Results and exit codes

PackVow compares the validated npm path set with the lock's exact path set.

| Status | Meaning |
| ---: | --- |
| `0` | The check completed and both path sets are equal, or help/version was shown. |
| `1` | The check completed and the path sets differ. |
| `2` | Invocation, input, npm version, lifecycle policy, temporary storage, npm execution, encoding, JSON, output shape, or another operational check failed. |

For status `0`, standard output is exactly the following JSON line:

```json
{"missing":[],"unexpected":[]}
```

For status `1`, `missing` contains lock paths absent from npm's result and `unexpected` contains npm paths absent from the lock. Both arrays are sorted by raw UTF-8 bytes. For example:

```json
{"missing":["README.md"],"unexpected":["README.txt"]}
```

Each result has exactly the two members shown in that order and ends with one LF.

An exit-status `2` failure keeps standard output empty. Standard error is one line beginning with `packvow: ` and ending with one LF. PackVow does not copy raw npm output or file contents into that diagnostic.

## Input and resource boundaries

- The final `<package-root>` entry must be an existing ordinary directory, not a symbolic link.
- The final `<lock-file>` entry and `<package-root>/package.json` must each be an existing ordinary file, not a symbolic link.
- The lock and package manifest are each limited to 16,777,216 bytes. Both must be strict UTF-8 without a byte-order mark and strict duplicate-member-free JSON.
- Standard output and standard error from each npm subprocess are each limited to 16,777,216 bytes.
- Both the lock `files` array and npm's returned `files` array are limited to 100,000 entries.
- After a successful dry run, the temporary `pack` directory must still be empty. PackVow then rechecks the package-root directory, lock file, and package manifest snapshots before comparing paths.
- With `--verify-stability`, both dry runs must return the same byte-sorted path set before comparison with the lock.

These checks detect changes to those three snapshots. They do not turn the complete package tree into an atomic snapshot.

## Read-only boundary and side effects

The read-only promise applies only to entries under `<package-root>`: PackVow does not create, replace, rename, or delete package-root entries. npm must still read package files to determine and assemble its dry-run pack result, and reads can update access-time metadata on file systems that record it.

PackVow writes its exclusive cache and pack destination below the operating system's temporary directory and attempts to remove the temporary root before returning. Forceful termination, operating-system failure, cleanup failure, or loss of permission can leave that temporary directory behind. The tool does not claim that the entire file system is write-free.

Paths in results and diagnostics can reveal private repository structure. Protect terminal logs and CI artifacts accordingly.

See [SECURITY.md](SECURITY.md) for the full threat model and vulnerability reporting process.

## Non-goals

PackVow does not:

- create, update, or repair a lock;
- publish, install, or download a package;
- create a distributable `.tgz` archive;
- run package lifecycle scripts;
- support npm major 12 or infer an unknown npm output format;
- process a workspace set or compare multiple packages in one invocation;
- hash or compare file contents, sizes, modes, permissions, ownership, or timestamps;
- validate exports, types, runtime behavior, license compliance, secrets, malware, provenance, signatures, or registry state;
- provide an atomic snapshot or a sandbox for a package root that changes concurrently;
- protect against a compromised Node.js runtime, npm executable, operating system, or account.

A clean result means only that the supported npm dry-run file set equals the supplied lock at that time.

## Deliberately separate from PathRoster

[PathRoster](https://github.com/7w0nder5/06-pathroster) walks an existing directory tree, reads ordinary file contents, computes SHA-256 digests, and creates or verifies an external integrity manifest. It describes the materialized tree independently of npm packaging rules.

PackVow does not inventory the whole tree and does not hash contents. It asks supported npm to calculate the package file set, then compares only the returned paths with an exact pre-existing lock. The two tools answer different questions and neither replaces the other.

## npm basis and adjacent tools

- npm documents `npm pack`, `--dry-run`, JSON output, workspace controls, and `--ignore-scripts` in the [npm pack reference](https://docs.npmjs.com/cli/v11/commands/npm-pack/).
- [`npm-packlist`](https://github.com/npm/npm-packlist) calculates the files that belong in an npm package. It is a library and does not enforce PackVow's exact versioned lock contract.
- Fluid Framework's [`generate packlist`](https://github.com/microsoft/FluidFramework/blob/main/build-tools/packages/build-cli/src/commands/generate/packlist.ts) command generates a path list from npm's dry-run JSON. PackVow instead checks an existing exact lock and returns a drift status.
- [`publint`](https://github.com/publint/publint) checks packaging compatibility and common package configuration problems. PackVow does not perform those lint rules; it checks only complete file-set equality.

The project is licensed under the [MIT License](LICENSE). Release history is recorded in [CHANGELOG.md](CHANGELOG.md).


---

[Project index](https://github.com/7w0nder5)　·　[CI runs](https://github.com/7w0nder5/09-packvow/actions)
