# Security Policy

## Supported versions

The current `0.1.x` release line receives security fixes. Older development snapshots are not supported.

## Reporting a vulnerability

Use the repository's private **Report a vulnerability** channel if it is available. If it is not available, open a minimal issue asking the maintainer for a private reporting channel. Do not include exploit details, private package paths, lock contents, npm output, or temporary-directory contents in a public issue.

Include the PackVow version, Node.js version, npm version, operating system, exact command form, expected result, and a minimal synthetic package root and lock. Replace real account names, host names, and private path segments before sharing evidence.

## Security model

PackVow is a narrow file-set drift checker. For:

```text
packvow check <package-root> --lock <lock-file>
```

it:

- accepts Node.js 22.21.0 or newer and npm major 10 or 11, and rejects npm major 12;
- reads the package manifest and rejects a `scripts` value that is not a non-array object;
- rejects an own `scripts` key named exactly `prepublishOnly`, `prepack`, or `prepare`, regardless of its value;
- invokes npm's pack dry run with fixed offline, JSON, no-script, no-workspace, no-log, and no-update-notifier tokens;
- validates one npm artifact with a `files` array whose records have string `path` members;
- ignores additional npm metadata and never falls back to guessed field names or text parsing;
- requires non-empty Unicode-scalar paths with `/` separators; rejects NUL, a leading `/`, backslashes, a leading ASCII drive prefix, and empty, `.`, or `..` segments;
- treats glob characters as ordinary characters and performs no case folding, Unicode normalization, separator conversion, percent decoding, or path cleaning;
- does not create, replace, rename, or delete entries under the package root;
- uses an exclusive operating-system temporary root beginning with `packvow-` for npm's cache and pack destination;
- returns `0` for equality, `1` for file-set drift, and `2` for contract or operational failure.

The lock must be strict UTF-8 without a byte-order mark. Duplicate JSON members are rejected. Its only top-level members are `schemaVersion` and `files`; the schema version token is exactly `1`, and the path strings are strictly ordered by raw UTF-8 bytes. npm paths satisfy the same path grammar, must be unique, and are sorted by raw UTF-8 bytes before comparison.

## Validation and resource bounds

- The final package-root entry must be an ordinary directory, and the final lock and package-manifest entries must be ordinary files; symbolic links in those final positions are rejected.
- The lock and package manifest are each limited to 16,777,216 bytes and must be strict UTF-8 without a byte-order mark.
- Each npm subprocess standard-output stream and standard-error stream is separately limited to 16,777,216 bytes.
- The npm version check times out after 10,000 ms; the pack dry run times out after 60,000 ms.
- Lock and npm file arrays are each limited to 100,000 entries.
- After a successful dry run, PackVow requires the temporary pack destination to remain empty and rechecks the package-root directory, lock, and package-manifest snapshots.

The snapshot checks do not make every package file atomic. Package files can still change concurrently without every change being detected.

## Fixed subprocess boundary

The version command is `npm --version` on POSIX and `npm.cmd --version` on Windows. PackVow runs it before and after the pack request. Both outputs must be the same stable npm 10 or 11 version plus LF.

The POSIX pack command is fixed as:

```text
npm pack . --dry-run --json --ignore-scripts --offline --workspaces=false --include-workspace-root=false --logs-max=0 --update-notifier=false
```

Windows uses the same tokens after `npm.cmd`. User-provided paths do not enter that Windows command. The package root is the subprocess working directory. The temporary locations are passed only through `npm_config_cache` and `npm_config_pack_destination`.

`--ignore-scripts` prevents npm from running package scripts during the dry run. The separate rejection of `prepublishOnly`, `prepack`, and `prepare` also prevents a repository from declaring pre-pack or publish-time mutation that would undermine the check's meaning. This policy does not make npm or Node.js a sandbox.

## Writes and cleanup

The read-only promise is limited to entries under the package root. npm reads package files to calculate and assemble the dry-run result; file reads can update access-time metadata.

PackVow writes an isolated `cache` directory and `pack` directory under its exclusive operating-system temporary root. It attempts to remove that root after normal completion and handled failures; cleanup failure is itself an operational error. Forceful termination, process or operating-system failure, and permission changes can prevent cleanup and leave the directory behind. Inspect and remove stale operating-system temporary directories beginning with `packvow-` according to local policy.

## Trust boundary and limits

PackVow detects accidental or unauthorized drift in the path set reported by a supported local npm executable. It does not establish that file contents are safe, correct, secret-free, or unchanged. It does not hash contents, validate runtime behavior, inspect a produced archive, verify registry state, or establish authorship, provenance, or signatures.

The following remain trusted:

- the Node.js runtime and npm executable found by the process;
- the operating system, file system, temporary directory, and account permissions;
- npm 10 or 11's implementation of offline dry-run packing;
- the supplied lock as the intended approval record.

The check is not an atomic snapshot. A party that can change the package root, lock, executable search path, environment, or temporary storage concurrently can invalidate the result. PackVow does not defend against a malicious npm executable, a compromised runtime, a hostile operating system, or npm implementation defects.

Different supported npm releases can calculate different file sets. PackVow reports that difference against the same exact lock; it does not declare the releases equivalent.

## Output handling

Package paths can reveal private project structure. Treat standard output, standard error, terminal transcripts, and CI artifacts as potentially sensitive.

Exit status `0` writes exactly `{"missing":[],"unexpected":[]}\n`. Exit status `1` writes the same two-member object with raw-UTF-8-sorted difference arrays. An operational failure returns exit status `2`, keeps standard output empty, and writes one bounded line beginning with `packvow: ` and ending with one LF. PackVow does not copy raw npm output or file contents into that diagnostic.
