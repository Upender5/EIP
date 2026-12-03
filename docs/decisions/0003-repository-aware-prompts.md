# ADR 0003 — Repository-aware prompts

The first Stage 6 workflow answers questions such as “Scan my repo and give me
details” using evidence from the selected checkout. Use `ask --repo <path>`
for an explicit root. The exact “scan my repo” or “scan my repository”
request, with an optional “and give me details”, selects the current directory
when no path is supplied. Other prompts follow the Stage 5 behavior unless
the user requests repository context with `--repo`.

Reuse the existing repository analysis and its filesystem boundary. Send
bounded metadata including file counts, technology signals with manifest
paths, and samples of relative directories and paths. Repository metadata
and the question are serialized as JSON data. The model receives no file
bodies and has no tools. The local CLI reports the inspected root, the
evidence used, and any scan warnings separately from the generated answer.
That evidence stays useful when the model produces an imprecise summary.

The complete request fits the existing Stage 5 prompt byte budget. Keep
entries whole and surface omitted context. Fail on an invalid root before
inference. An analysis that returns usable partial evidence can still be
summarized with a nonzero exit status and a visible incomplete marker.

Verify the same question against two repositories with different manifests,
then check ordinary prompts, a bad root, partial analysis, ignored files,
Unicode evidence, a limited context, and a live local generation. This
increment covers S6-2. Structured task conversion, planning, controlled file
reads and writes, and task execution remain separate milestones.
