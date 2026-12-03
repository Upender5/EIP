# ADR 0004 — Approved single-file workflows

Stage 6 supports one explicit, existing text file per task in a trusted local
checkout. The user supplies the requirement, repository, and relative file
path. They can provide exact replacement text for deterministic changes or
ask the verified local model for a draft using a
[structured Ollama response](https://docs.ollama.com/capabilities/structured-outputs).
The requirement and target become a
structured replacement task with preview, approval, application, and
verification steps.

The planner uses the existing discovery and bounded text reader. It previews
the exact old and proposed text in a versioned JSON plan. The plan digest
binds the root, path, requirement, and both texts. The executor requires that
digest as a separate approval argument and verifies the current content
before applying. The digest identifies reviewed bytes. It does not
establish who authored the plan.

An exclusive lock in the target directory serializes EIP writers. The executor writes a
temporary file in the same directory, rechecks the target, and atomically
renames the temporary file into place. Verification compares the resulting
bytes with the approved text. The result records each step and distinguishes
a pre-apply failure from a verification failure after replacement.

The first implementation verifies the exact bytes. Project tests and code
execution remain manual.
External editors need to leave the target unchanged during application.
The lock coordinates EIP only, and a killed process can leave a stale lock.
Multiple-file transactions and project test execution are separate work.

The live Windows smoke test used the verified local Qwen model to draft
`Before` → `EIP_OK` in a temporary checkout. The wrong digest left the
file untouched. The approved digest returned all four execution milestones
and byte verification passed. The concurrent-writer test verifies that two
plans targeting the same physical file from different repository roots
cannot both apply.
