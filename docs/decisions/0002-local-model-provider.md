# ADR 0002 — Local model provider

The CLI depends on the `ModelProvider` catalog contract. The Ollama adapter
owns HTTP and response parsing. The existing `doctor` command shares the adapter's
request and parser while reporting service reachability and model availability
separately.

The catalog uses the [Ollama model list endpoint](https://docs.ollama.com/api/tags)
on IPv4 loopback with redirects disabled, a two-second deadline, and a
256 KiB decoded HTTP body limit. Names are sorted and deduplicated. An empty
catalog is a successful result. HTTP, encoding, JSON, or schema failures
produce an error without displaying the raw response body. A catalog entry
confirms the daemon reports a tag. Local inference still needs verification.

## Stage 5 acceptance cases

| Check                         | Expected behavior                                                                                                                       | Worst case to exercise                                                                                                          | Bottleneck to measure                                                                          |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| S5-1 Provider contract        | CLI consumes a sorted list of names through a provider-independent interface with optional cancellation.                                | Provider-specific schema or request details leak into command logic.                                                            | Provider startup and I/O dominate the interface call.                                          |
| S5-2 Ollama connection        | Read the tags endpoint on loopback, with a deadline and redirects disabled.                                                             | Daemon stopped, port served by another process, redirect, or stalled response body.                                             | Connection latency and daemon queue time against the catalog deadline.                         |
| S5-3 Model discovery          | List valid entries in deterministic order and report an empty catalog as success.                                                       | Invalid UTF-8, malformed or oversized catalog, missing selected tag, or a cloud-backed tag mistaken for on-device availability. | Catalog size, model availability, and disk footprint.                                          |
| S5-4 Prompt and response      | Send one explicitly selected model a user-provided prompt and return a complete response. Use an on-device model for inference.         | Missing model, unexpectedly large request, cold load failure, or memory exhaustion.                                             | Cold versus warm load time and generation throughput.                                          |
| S5-5 Streaming                | Decode UTF-8 and newline-delimited JSON incrementally and require a valid terminal event.                                               | A byte sequence or JSON record spans chunks, a stream disconnects, or completion is missing.                                    | Time to first token and buffering when the output consumer is slow.                            |
| S5-6 Failure and cancellation | Distinguish offline, HTTP failure, timeout, and cancellation during generation. Release the request and report a failed partial stream. | The daemon accepts the request but never emits a token, or the user cancels during model load.                                  | Queue and model-load delays can consume the generation deadline.                               |
| S5-7 Response validation      | Check protocol fields and completion state before presenting a successful result. Treat generated text as untrusted data.               | Malformed, truncated, wrong-model, or empty response after HTTP 200.                                                            | Parse and validate under byte limits while measuring inference separately.                     |
| S5-8 Context and token limits | Bound prompt size, context, and output independently. Reject over-budget input with an actionable message.                              | Token estimate undercounts dense text, or a large context exhausts memory and forces CPU fallback.                              | KV-cache memory, prompt ingestion time, and output token throughput.                           |
| S5-9 Local Qwen verification  | Generate with `qwen3.5:2b` using synthetic prompts and record cold and warm timings, token counts, and available memory.                | Missing tag, unsupported hardware configuration, memory exhaustion, or unusable output.                                         | Load time, first-token latency, tokens per second, and peak memory on the development machine. |

Generation takes one user prompt and an explicit model. The first supported
artifact is the verified local Qwen Q8_0 manifest. The adapter checks its
catalog digest before sending prompt text, which limits this baseline to a
known on-device artifact. A changed digest requires review. The CLI and
provider validate limits before inference. One-shot output and streamed output
use the same terminal-event validation. The streaming interface exposes text
chunks and delivers usage metrics only after successful completion.
Repository context, tool execution, and automated retries are outside this
stage. The [Ollama chat API](https://docs.ollama.com/api/chat) supplies timings
and token counts for smoke tests.

## Verification on December 3, 2026

The compiled CLI sent the same synthetic prompt twice through Ollama 0.40.19.
Both responses returned `EIP_OK` and stopped after four output tokens. Ollama
reported 15.09 seconds total and 13.16 seconds loading on the cold request,
followed by 0.79 seconds total and 0.01 seconds loading on the warm request.
`ollama ps` showed 100% CPU at a 2,048-token context. Windows reported a
2,747 MiB peak working set for the model runner over its process lifetime.
These are development-machine measurements. They vary with caching, hardware,
and workload.

The streaming smoke test returned `EIP_OK`. The four-token output limit
returned `finishReason: "length"` at four tokens. Automated tests cover
missing and changed model artifacts, timeout and cancellation, malformed
responses, split UTF-8 and JSON records, a stream ending without a terminal
record, and invalid input and usage limits. The prompt byte ceiling is a
conservative preflight bound. Ollama enforces the runtime context and output
configuration and reports actual token counts.
