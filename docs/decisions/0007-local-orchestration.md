# Stage 9 local orchestration

An engineer can turn an objective into a reviewable sequence of local engineering work. The workflow manager schedules a directed acyclic graph, a set of tasks where links specify prerequisites and cannot form cycles. Stage 9 ships one built-in graph. Each worker receives a versioned message with the objective and prerequisite outputs. The manager owns dispatch, status and approval.

| Case | Acceptance                                                                                           |
| ---- | ---------------------------------------------------------------------------------------------------- |
| S9-1 | Versioned execution and response contracts with explicit task outcomes                               |
| S9-2 | Validate dependency IDs, duplicates and cycles before dispatch                                       |
| S9-3 | Persist running and terminal transitions and resume from the last saved milestone                    |
| S9-4 | Bound retries, preserve completed work and recover interrupted attempts                              |
| S9-5 | Use dedicated research, product, architecture, development and QA workers under the workflow manager |
| S9-6 | Pass only declared prerequisite outputs and validate messages before storing them                    |
| S9-7 | Enforce read-only worker permissions, bounded output, attempt deadlines and explicit final approval  |
| S9-8 | Verify a multi-step run through the CLI, including failure and recovery                              |

The first workflow produces a development handoff and a static quality review. Code changes stay within the existing Stage 6 file workflow with its exact replacement approval and Stage 7 risk checks. A Stage 9 approval acknowledges the reviewed report. It grants no file or GitHub permissions.

Keep run state outside the repository. The selected OS user owns that data. The state may include private objectives and notes about the repository. A digest binds approval to the saved execution record. The local file relies on OS access control for integrity and confidentiality. State files are unsuitable as shared approval credentials.

The baseline uses deterministic workers and existing read-only EIP tools. It adds no hosted services or model calls. A pluggable agent runtime could offer more flexible planning, at the cost of nondeterministic outputs and more extensive validation. Parallel scheduling introduces shared-resource and retry concerns. Sequential dispatch is sufficient for the initial graph.

## Verification

The full quality gate passed with 264 tests passing and two Windows file-symlink tests skipped. Stage 9 tests covered dependency ordering and invalid graphs, worker contract violations, permission boundaries, timeout and cancellation, attempt exhaustion, saved-state recovery, concurrent access, unsafe paths, malformed state, wrong approval digests and repeated decisions.

A compiled CLI exercise completed the engineering workflow against a temporary project. The operator separately applied an exact one-file change using the existing approval workflow, ran a fresh static review and accepted the new report. The smoke test rejected both an incorrect digest and a digest from the earlier report. Static QA and report approval do not establish that the target project's own tests passed.
