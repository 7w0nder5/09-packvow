# Changelog

All notable changes to this project are documented in this file.

## [0.1.0] - 2026-12-02

### Added

- Added the zero-runtime-dependency `packvow` command-line tool for Node.js 22.21.0 or newer and npm major 10 or 11.
- Added `packvow check <package-root> --lock <lock-file>` for comparing npm's offline dry-run pack file set with an exact versioned lock.
- Added exact `--help` and `--version` forms with fixed status and output behavior.
- Added the strict `schemaVersion: 1` and `files` lock contract, duplicate-member rejection, complete Unicode scalar validation, and canonical raw UTF-8 byte ordering.
- Added one exact path grammar: non-empty Unicode-scalar strings with `/` separators, excluding NUL, leading `/`, backslashes, leading ASCII drive prefixes, and empty, `.`, or `..` segments; glob characters remain ordinary characters and paths are never rewritten.
- Added npm major 12 rejection and strict validation of the npm 10/11 one-artifact JSON shape while ignoring unrelated npm metadata.
- Added fixed POSIX and Windows npm command tokens, offline and no-script execution, lifecycle own-key rejection, and workspace suppression.
- Added an exclusive `packvow-` operating-system temporary root for npm cache and pack-destination writes, with attempted cleanup after normal completion and handled failures.
- Added stable ordinary-file checks for the lock and package manifest, a stable ordinary-directory check for the package root, empty pack-destination enforcement, 16,777,216-byte input/stream limits, and fixed npm timeouts.
- Added deterministic `missing` and `unexpected` JSON results, raw-UTF-8-sorted differences, and exit statuses `0`, `1`, and `2` for equality, file-set drift, and contract or operational failure.
