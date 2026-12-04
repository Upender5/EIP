# Stage 8 engineering knowledge and GitHub

## Context

An engineer needs to inspect a named GitHub repository and compare engineering choices using local project evidence. A GitHub account may have access to several organizations. Local research may contain confidential project decisions. Keep the two inputs separate and require a deliberate action to publish anything.

## Decisions and acceptance criteria

| Case  | Required behavior                                                                        | Failure or boundary to verify                                                                          |
| ----- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| S8-1  | Authenticate to GitHub for an explicitly selected operation                              | Missing, invalid, or insufficient credentials produce actionable errors without disclosing credentials |
| S8-2  | Return repository and branch metadata for an explicit owner and repository               | Reject malformed identifiers, surface unavailable or incomplete results                                |
| S8-3  | Read issue and pull request metadata                                                     | Distinguish the two types, bound pagination and treat all remote text as data                          |
| S8-4  | Preview the exact scope of a supported GitHub change and require separate human approval | A rejected or changed plan must cause zero remote writes                                               |
| S8-5  | Scope persistent project knowledge to its local project                                  | Prove separation with two projects and reject unsafe paths                                             |
| S8-6  | Retrieve bounded, attributable results deterministically                                 | Exercise a relevant hit, a miss, stable ordering and a result limit                                    |
| S8-7  | Create a new EIP catalog using attributable records from the existing research           | Pin provenance and preserve the research review status                                                 |
| S8-8  | Keep identity, category, observations and evidence together                              | Reject invalid records and keep patterns separate from technologies                                    |
| S8-9  | Expose the basis and date of lifecycle judgments and reproduce scores                    | Unknown, stale or conflicting evidence must remain visible                                             |
| S8-10 | Capture requirements and compare alternatives under the same rules                       | Handle missing information, hard exclusions, ties and insufficient evidence                            |
| S8-11 | Generate reproducible engineering documentation                                          | Retain provenance, uncertainties and the human decision point                                          |

## Alternatives and consequences

Start with local retrieval that can be tested against a small corpus. A hosted vector index would introduce recurring storage, synchronization and tenant isolation obligations. Revisit indexing when measured relevance or latency on representative projects falls short.

The existing research describes a ten-dimension production-readiness baseline. A baseline is a starting point for discussion. A production recommendation requires version-specific lifecycle evidence, project constraints and review. Keep a user's preference visible and distinguish eligibility, comparative score and confidence. An unknown lifecycle cannot establish that a version receives security fixes.

GitHub authorization applies to the selected GitHub resource. It does not establish EIP organization membership, device enrollment or permission to share project memory. The local CLI inherits the trusted OS-user boundary described in ADR 0005. Each remote publication needs separate authorization. Offline verification should exercise the outbound request contract using synthetic data.

## Verification on December 4, 2026

The full quality gate passed with 258 tests passing and two Windows file-link tests skipped. The first run timed out in an existing redaction test. The engineering modules now load on demand, and the full rerun passed with the original redaction assertions and timeout.

Authenticated live reads covered the account, repository visibility, branch lookup and enumeration, issue list and pull request list. The live issue and pull request lists were empty. Offline fixtures covered populated lists, error handling and exact approved branch creation. The write acceptance test used a simulated response. GitHub reported that the EIP repository was public at the time of verification.

All 71 catalog rows and 23 upstream fields matched the pinned CSV. The six architecture patterns remain distinct. All imported records retain baseline review status. Dated lifecycle evidence covers Node.js release lines 20 and 24. The evaluator distinguishes supported, unsupported, stale, unknown and conflicting evidence. Additional release lines require their own dated sources.

The compiled CLI smoke test used isolated temporary projects and state. It verified persistence, project isolation, relevant hits, misses, stable ordering, result limits, a completed questionnaire, evidence-aware comparison and byte-identical Markdown across two runs. Free-text constraints await human confirmation. The branch preview worked offline and a changed branch name invalidated approval before authentication.

## Source material

- [Canonical research catalog](https://github.com/Upender5/engineering-knowledge-base/blob/d1d16fa86595a25e8f49999b2167eae93ef98441/data/core-technologies.csv)
- [Scoring model](https://github.com/Upender5/engineering-knowledge-base/blob/d1d16fa86595a25e8f49999b2167eae93ef98441/methodology/SCORING_MODEL.md)
- [Questionnaire](https://github.com/Upender5/engineering-knowledge-base/blob/d1d16fa86595a25e8f49999b2167eae93ef98441/methodology/QUESTIONNAIRE.md)
- [Recommendation methodology](https://github.com/Upender5/engineering-knowledge-base/blob/d1d16fa86595a25e8f49999b2167eae93ef98441/methodology/RECOMMENDATION_ENGINE.md)
