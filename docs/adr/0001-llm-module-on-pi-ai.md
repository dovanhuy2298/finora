# LLM module wraps pi-ai / pi-agent-core (spike passed offline)

Status: accepted, with live-provider checks still open (see "Not verified").

## Decision

One `LlmModule` (`apps/api/src/llm`) is the only code that touches an LLM library. The rest of the api depends on the `LlmProvider` port in `apps/api/src/ports.ts`. The implementation, `PiLlmProvider`, is built on `@earendil-works/pi-ai` and the tool loop (ticket for the agent) on `@earendil-works/pi-agent-core`. Vercel AI SDK stays the fallback behind the same port; it was not needed.

- Pinned exactly: `@earendil-works/pi-ai@1.7.0`, `@earendil-works/pi-agent-core@1.7.0`. The decision in ticket 11 named the old `@mariozechner/*` scope. That scope still resolves (0.73.1) but pi-ai there is deprecated with "use @earendil-works/pi-ai"; the live line is 1.x under `@earendil-works`.
- Not used: `pi-coding-agent` (write/bash tools, against ticket 08).
- Config (`config.ts`, pure): `LLM_AGENT_MODELS` (comma list of `provider:model`, first is default), `LLM_EXTRACT_MODEL`, optional `LLM_JUDGE_MODEL` (third role, the Advice classifier: `provider:model`, no tools or vision needed, falls back to the agent model of the turn when unset), per-provider keys, `OPENAI_COMPATIBLE_BASE_URL`, `OPENAI_COMPATIBLE_TOOLS` / `OPENAI_COMPATIBLE_VISION`. Anthropic, OpenAI and Gemini models are assumed to have tools and vision. Startup fails on: unknown provider, missing key or base URL, agent model without `tools`, extract model without `vision`, only one of the two roles set. Neither role set is allowed: the api boots and `stream()` fails with a clear error.
- No automatic fallback between models: a failed call surfaces as an error to the caller (SSE `error` event in the test stand-in), per ticket 11.

## Spike results

Run against a local mock OpenAI-compatible server (`apps/api/test/harness/mock-openai.ts`), through the real Nest app and HTTP/SSE (`apps/api/test/llm-provider.spec.ts`), plus a throwaway script driving `pi-agent-core`'s `Agent`.

| Check | Result |
| --- | --- |
| Tool calling (tool definition sent, streamed partial arguments parsed into one `tool_call`) | works |
| Image input (base64 PNG arrives as `image_url` data URL on the extract role) | works |
| Custom OpenAI-compatible base URL, Bearer key | works |
| Stream to SSE (text deltas, `done` naming the model, error event on HTTP 500) | works |
| Per-message model choice from `LLM_AGENT_MODELS` | works |
| `pi-agent-core` `Agent` running prompt -> tool call -> tool result -> final answer | works (mock) |

## Findings that affect the rest of the build

1. **pi-ai and pi-agent-core are ESM-only** (package `exports` have only an `import` condition, so `require()` fails with `ERR_PACKAGE_PATH_NOT_EXPORTED`), while the api is CommonJS. The module loads them with a real dynamic `import()` hidden from tsc via `new Function`. Types are not imported from the library: `pi-provider.ts` declares the small slice it uses, which also keeps library types out of the rest of the api. Cost: jest must run with `node --experimental-vm-modules` (set in `apps/api/package.json`), and Node >= 22.19 is required (the dev image is `node:22`).
   Under jest, V8 reuses the compiled `new Function` across test files, which binds it to the first test environment and fails later suites with "Test environment has been torn down" (seen with a cold jest cache). The function source carries a random comment so each module instance compiles its own.
2. Use `@earendil-works/pi-ai/compat` (`streamSimple`) with hand-built `Model` objects. The root export has no `streamSimple`; `compat` is documented as temporary, so the first library upgrade may move this. The `Model` shape is rich; we fill the few required fields (costs 0, 128k context, 8k max tokens) and do not use the generated catalog.
3. The 1.x API is large and moves fast; keep it behind `LlmModule` and the exact pins.

## Not verified (no provider keys in the build environment)

- Real Anthropic, OpenAI and Gemini calls (key handling, the `google-generative-ai` base URL I hard-coded, tool/vision behaviour of the actual APIs).
- Any real self-deployed OpenAI-compatible model; only a mock was exercised, so quirks of real servers (tool-call delta shapes, image support) are untested.
- Token cost in money: not computed. Token usage itself is now surfaced: `PiLlmProvider` puts pi-ai's `usage` (input/output tokens) on the `done` event, and every call is logged in the `LlmUsage` table for the daily token budget (`LLM_DAILY_TOKEN_LIMIT`, Vietnam day, ticket 08). Real providers still need a live check that they report usage.
- `PiLlmProvider` uses `pi-ai` only; `pi-agent-core` was exercised in a throwaway script, not yet wired in (agent ticket).
- Docker stack was not started; only the test suite and `tsc --noEmit` ran.

Run these with real keys before relying on a given model; the ticket 08 ten-question set is the acceptance test per agent model.
