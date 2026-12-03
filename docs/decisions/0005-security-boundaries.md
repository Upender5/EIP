# ADR 0005 — Stage 7 security boundaries

## Local enforcement

EIP reviews bounded text through the existing repository boundary. Review
findings contain rule IDs and locations. Secret matches and source excerpts
stay out of the report. A baseline covers TypeScript and JavaScript syntax,
selected risky APIs, hardcoded credentials, and npm dependency metadata.
Known dependency advisories require an explicitly supplied local snapshot.
An absent snapshot or unsupported ecosystem leaves advisory coverage
unavailable. A clean report is evidence about the rules that ran.

Git write approvals bind the repository, checked-out branch, HEAD, exact
index entry, and before-and-after text. The local policy protects `main`,
`master`, `trunk`, `production`, `release`, their slash-prefixed namespaces,
and detached worktrees. Higher-risk writes require an additional approval
digest and a user-owned audit file. An inverse plan is a new approval with
the same stale-file checks. Receipts carry digests, decisions, and milestones.
They exclude file contents and model prompts.

The trust boundary is a workspace controlled by its local OS user.
Same-account processes and filesystem administrators retain OS-level
privileges. The CLI supplies neither authenticated account attribution nor
a tamper-proof audit ledger.

## Account, organization, and device sharing

Keep source and ideas inside their owner-selected workspace by default.
Treat individual accounts and organizations as separate tenants. Bind every
workspace, object, job, and key to its tenant and enforce authorization at
each API, background job, and device. Subscription tier enables features.
Workspace membership and explicit grants authorize access.

Enroll devices with cryptographic identities and an authenticated owner or
administrator approval. Enforce grants per recipient, device, workspace,
object scope, permission, and expiry. Start with separate permissions for
metadata, content read, change proposal, change application, and onward
sharing. A device connection alone conveys zero workspace permissions.
Use tenant-scoped encryption keys and authenticated encrypted connections.
For mesh-only sharing, allow content and workspace keys to move only between
the explicitly authorized enrolled devices. Keep the service in the control
plane with the minimum metadata needed to enroll, authorize, and revoke
devices. Keep source, prompt content, and workspace decryption keys off that
service.
Require reauthentication for new devices, sensitive exports, and grants.
Support revocation, key rotation, and online authorization for subsequent
access. Previously copied bytes require their own retention and endpoint
controls.

Keep provider credentials, caches, backups, and telemetry inside the same
boundary. Before release, test cross-tenant object references, revoked or
offline devices, expired grants, worker isolation, recovery, and audit access.
Publish assurance claims only for controls that have been implemented and
independently verified. Stage 7 implements local controls. Account identities,
entitlements, connected-device transport, and sharing grants are tracked as
future product work.

The authorization boundary follows [NIST zero trust guidance](https://csrc.nist.gov/pubs/sp/800/207/final)
and [OWASP's authorization guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html).

## Verification

The project quality gate passed with 239 tests and two Windows native
file-symlink skips. The compiled CLI smoke test confirmed redacted secret
findings, exact-version advisory matching, rejection of a missing risk
approval, a content-free audit receipt, and exact restoration from an
approved inverse plan. Git integration tests also exercised protected
branches, an index change after preview, and a repository-local executable
with the Git name.
