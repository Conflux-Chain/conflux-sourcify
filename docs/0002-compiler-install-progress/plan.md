# Compiler Snapshot Install Progress Output Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Add an opt-in `--verbose` mode to `scripts/install-compiler-snapshot` that reports stable per-file progress without changing default output or security checks.

**Architecture:** Keep the existing manifest iteration, download, copy, digest verification, and temporary snapshot flow. Thread a boolean verbose flag through install and verification helpers, emitting progress only at file boundaries. Reuse the existing Python test style and subprocess fixtures where possible.

**Tech Stack:** Python 3, argparse, unittest, existing shell scripts and compiler snapshot test fixtures.

**Spec:** `docs/0002-compiler-install-progress/spec.md` and `docs/0002-compiler-install-progress/design.md`

## Global Constraints

- Default mode emits no per-file progress.
- Verbose output contains only sequence, total, manifest key, action, and completion state.
- `curl` remains quiet and no byte-level progress bar is added.
- Existing digest, permission, layout, approval, and failure behavior remains unchanged.
- Existing uncommitted business changes are outside this plan.

## Review Focus

- Empty or one-entry manifests must produce correct `N/N` counters. Test in the snapshot script test fixture.
- `--verify-only --verbose` must report files without downloading or writing a new snapshot. Test with the existing verify-only fixture.
- A failed download or digest check must not print a false completion event. Test with the existing failure fixture.
- Reused and downloaded entries must be distinguishable. Test a mixed previous snapshot fixture.
- Paths and URLs must not leak into logs beyond manifest keys. Assert output content in subprocess tests.

### Task 1: Add the verbose option and installation progress

**Files:**
- Modify: `scripts/install-compiler-snapshot`
- Test: `test/snapshots/test_install_compiler_snapshot.py` or the repository's existing snapshot-script test file

**Interfaces:**
- Produces parser flag `args.verbose: bool`.
- Produces `stage(..., verbose: bool)` progress behavior consumed by later verification work.

- [ ] Add a failing test asserting `--help` lists `--verbose` and default execution has no per-file progress.
- [ ] Run the focused snapshot test and confirm the new assertions fail.
- [ ] Add the argparse flag and thread it into the install path.
- [x] Add `[index/total] reusing|downloading <key>` and completion output around existing file operations, without changing operation order or validation.
- [x] Run the focused test and confirm it passes.
- [ ] Commit with `feat: add verbose compiler snapshot install progress`.

### Task 2: Add verbose verification and failure coverage

**Files:**
- Modify: `scripts/install-compiler-snapshot`
- Test: `test/snapshots/test_install_compiler_snapshot.py` or the repository's existing snapshot-script test file

**Interfaces:**
- Consumes the `verbose` flag from Task 1.
- Produces `verify(..., verbose: bool)` behavior for `--verify-only`.

- [x] Add tests for `--verify-only --verbose`, default silence, and completion output.
- [x] Run the focused tests and confirm they pass.
- [x] Thread `verbose` through verification and emit the same stable counters and completion states without downloads or writes.
- [x] Run focused tests, then the complete snapshot test suite.
- [ ] Commit with `test: cover verbose compiler snapshot progress`.

### Task 3: Final verification and delivery

**Files:**
- No product files beyond the Task 1 and Task 2 changes.
- Update: `docs/0002-compiler-install-progress/plan.md` with completed checkboxes and evidence.

- [x] Run the focused snapshot tests, Python syntax compilation, and relevant repository checks. `12` snapshot tests passed and `git diff --check` passed.
- [x] Inspect the diff and confirm unrelated working-tree changes remain untouched.
- [ ] Commit the plan evidence as `docs: record compiler progress verification`.
- [ ] Push the current branch.
- [ ] Create a Draft PR that links the spec, design, plan, and ADR, and lists test evidence and remaining limitations.
