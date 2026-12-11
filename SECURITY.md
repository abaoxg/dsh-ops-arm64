# Security policy

## Scope

This project edits files inside an installed `dsh-ops` package. That is a
privileged operation, and the design reflects it:

- Every patch is a declared, exact text substitution — there is no code
  generation and no dynamic evaluation of upstream content.
- A failure aborts the whole set before anything is written.
- `apply` saves the originals so `revert` works offline.
- The build script refuses to install a binary it cannot execute.

## Reporting a vulnerability

Open a private security advisory on this repository. Please include:

- what the flaw allows;
- the steps to reproduce;
- the affected version.

Expect an initial reply within a week.

## Things worth reporting

- A patch that could match the wrong location (ambiguous anchor).
- A path traversal in `--root` or `--profile` handling.
- The build script staging a binary that fails its own verification.
- Any case where `apply` leaves a file partially modified.

## Things out of scope

- Vulnerabilities in `dsh-ops` itself — report those upstream.
- Vulnerabilities in DSH, Node, or Rust — report those to the relevant project.
- The fact that this project patches a dependency at all. That is its stated
  purpose, documented in the README and NOTICE.
