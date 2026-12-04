# Stage 11 controlled validation

Use a temporary Git repository with a dependency-free JavaScript greeting module. The same fixture must support a clean baseline, an approved change, verification of the new behavior and rollback. The validator creates the fixture from fixed source, installs nothing and uses no Git remote. A separate optional run checks the pinned local Ollama model against the same task. The validator applies only a predefined fixture change.

| Case   | Acceptance                                                                                                        |
| ------ | ----------------------------------------------------------------------------------------------------------------- |
| S11-1  | Create a disposable repository with an initial commit, no remote and no production data                           |
| S11-2  | Verify expected file paths and literal matches, exclusions and incomplete analysis                                |
| S11-3  | Verify Node.js manifest evidence and malformed manifest warnings                                                  |
| S11-4  | Check exact requirement capture, orchestration handoff and a bounded model proposal with the optional local model |
| S11-5  | Verify an unchanged preview, an independently approved implementation and exact written bytes                     |
| S11-6  | Run the fixture's tests before and after the change and prove the tests reject the wrong behavior                 |
| S11-7  | Confirm a synthetic secret is detected without disclosure and verify clean static QA after cleanup                |
| S11-8  | Reject protected branches, stale Git context, wrong approval and missing risk approval                            |
| S11-9  | Reject out-of-band edits and replay, verify reviewed rollback and return Git to a clean worktree                  |
| S11-10 | Record verification evidence, limits and follow-up improvements                                                   |
| S11-11 | Obtain the repository owner's approval for a named target and scope                                               |

This exercise supports an owner decision for a limited local pilot. The fixture cannot establish that EIP understands InvestIQ's architecture, data classifications, tests or compliance requirements. Establish the target, permitted actions, data boundaries, backup or worktree, test evidence and rollback owner before starting a pilot on an important repository. Initial review can use a sanitized or disposable copy with read-only tools. Any file changes, Git publication or external model use require their own authorization.

## Verification

The full quality gate passed with 266 tests passing, two Windows file-symlink skips and a successful build using two Vitest workers.

Both compiled CLI runs passed cases S11-1 through S11-9, including the live fixture draft with the locally installed `qwen3.5:2b` model. The draft matched the narrowly scoped source change and left the file unchanged. The script applied a fixed change after both approval checks, verified the exact bytes and ran the fixture tests. The rollback restored the prior bytes, behavior, Git HEAD and clean status.

The negative cases exercised a malformed manifest, the wrong product behavior, a synthetic credential, a protected branch, a changed branch or index, an independent file edit, a wrong digest, absent risk approval and replay of an already applied plan. Audit output omitted source text. The fixture and audit files were removed when each run finished.

## Limitations and follow-up

- The fixture is a small, dependency-free JavaScript repository. Add a second sanitized fixture that reflects the candidate project's stack, directory size and build workflow before expanding the pilot.
- The live model result verifies one short, deterministic edit. Evaluate representative requirements, ambiguity, unsupported requests and regressions on synthetic inputs before relying on broader model suggestions.
- Source workflow covers one existing bounded UTF-8 file at a time. The operator runs the selected project's own tests separately.
- Static QA detects selected rules. Dependency advisory review requires a current trusted snapshot, and project-specific security and compliance review remain separate.
- Git verification used a disposable local repository. EIP's remote branch creation and any cloud deployment are outside this run.
- Keep S11-11 open until the target owner confirms an explicit scope and review process. InvestIQ was outside the validation.
- Under default test parallelism, an existing CLI command-contract test exceeded its five-second test timer by about 200 ms. On a constrained Windows workstation, set `VITEST_MAX_WORKERS=2` for the full gate. This changes scheduling and preserves test assertions and per-command timeouts.
