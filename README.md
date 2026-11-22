# Browser Agent

A local browser automation workspace built from [PRD.md](PRD.md). Enter a task, watch real Chromium actions and screenshots, approve interactions, and export the final result.

This first implementation delivers a working vertical slice. It uses Next.js route handlers, an in-process queue, and local JSON/image storage. The PRD's separate Express API, BullMQ/Redis workers, PostgreSQL, and S3 are not implemented yet.

## Run locally

Requires Node.js 22 or later and npm.

```sh
npm install
npx playwright install chromium
npm run dev
```

Open **http://127.0.0.1:3000**.

Choose **Guided demo**, then **Run task**. The demo drives an actual browser through a bundled book catalog, sorts the books, extracts the highest-rated entries, pauses before saving the reading list, and returns a table. Approve within 60 seconds. Sample prices and ratings are illustrative; the action plan is scripted and does not use an LLM or access a real bookstore.

## Live AI runs

Copy `.env.example` to `.env.local`, set `GEMINI_API_KEY`, and restart Next.js. Choose **Live agent**, enter a task and optional start URL, then run it. A simple starting task is “Read example.com and return its title and purpose” with `https://example.com` as the start URL.

| Variable | Default | Purpose |
| --- | --- | --- |
| `GEMINI_API_KEY` | Unset | Required for live model calls; server-side only |
| `GEMINI_MODEL` | `gemini-2.5-flash` | Gemini model supporting function calling (default disables thinking to fit the turn budget) |
| `GEMINI_BASE_URL` | `https://generativelanguage.googleapis.com/v1beta/openai` | Google Gemini API compatibility endpoint |
| `BROWSER_DATA_DIR` | `.data` | Local records and screenshots |
| `BROWSER_DENIED_DOMAINS` | Empty | Comma-separated global domain denylist, including subdomains |

Requests go to Google using its [Gemini API compatibility endpoint](https://ai.google.dev/gemini-api/docs/openai#function-calling), authenticated with your Gemini key. Get a key from [Google AI Studio](https://aistudio.google.com/apikey). Each turn is forced to return one browser action. Live model execution requires your own key and incurs provider charges. The guided demo and automated tests need no key.

## Implemented

- Responsive workspace, task composer, exact domain allowlist, and configurable step limit.
- Real Playwright browser session per run, closed on completion, failure, or cancellation.
- Observe → decide → act loop, runtime argument validation, error feedback, repeated-action detection, and bounded model requests.
- Navigation, click, type, select, scroll, back, screenshot, visible-page extraction, text waits, yes/no questions, and finish actions. Extraction returns page observations for the model to structure; arbitrary JSON Schema extraction and navigation/element wait conditions remain future work.
- Short action summaries, action arguments, output, elapsed time, token usage, and screenshot inspection. Hidden model reasoning is not requested or exposed.
- Approval for every live click, type, and selection. This conservative first policy includes ordinary interactions. Password/payment-like input fields are blocked by a heuristic. Approval requests expire after 60 seconds; rejection or expiry stops the run.
- Screenshots before approval and after completed actions; final JSON/table/text rendering, copy, and download.
- Local history and replay, atomic per-run file writes, and explicit failure of interrupted runs after a process restart.
- Two concurrent local runs, a maximum of ten outstanding runs, and a workspace-wide limit of 50 runs per rolling 24 hours.
- Defaults of 25 steps, five minutes, and 30,000 tokens. The model request uses a conservative byte estimate to reserve the next turn's input/output; reported usage is accumulated. Dollar costs are not calculated.

## API

| Method | Route | Purpose |
| --- | --- | --- |
| POST | `/api/runs` | `{ task, startUrl?, mode?: "live" or "demo", config? }` |
| GET | `/api/runs` | History summaries |
| GET | `/api/runs/:id` | Complete run and steps |
| GET | `/api/runs/:id/events` | SSE snapshots, revision IDs, and heartbeat comments |
| POST | `/api/runs/:id/cancel` | Cancel and close the browser |
| POST | `/api/runs/:id/approvals/:approvalId` | `{ decision: "approved" or "rejected" }` |
| GET | `/api/runs/:id/screenshots/:index` | Recorded screenshot |
| GET | `/health` | Local store readiness and model configuration status |

`config` accepts `maxSteps` (1–50), `allowedDomains` (up to 20 exact hostnames), `tokenBudget` (2,000–100,000), and `timeoutMs` (10,000–300,000). Each SSE `snapshot` event contains the current complete run, allowing reconnection without missing steps. The run also contains a revisioned event log. This is a simpler first transport than the PRD's separate named incremental event payloads.

Runs are shared across this one local workspace; there are no user accounts or per-user ownership checks. The queue is not a durable job broker. Use one long-lived Node.js process and one data directory; serverless hosting and multiple replicas are unsupported.

## Safety and limitations

The dev and production scripts bind to loopback. Keep this MVP local; it is not ready for public deployment.

URL checks block non-web protocols, credentials in URLs, nonstandard ports, local hostnames, and private/reserved IPv4 and IPv6 addresses. DNS is checked for browser requests and redirect targets; optional exact hostname allowlists and a denylist apply. WebSockets, service workers, downloads, extra pages, and non-approved non-GET requests are blocked. Page content is framed as untrusted data in the model prompt.

These checks are defense in depth, not a network sandbox. DNS validation and the browser's actual connection are separate operations, so DNS rebinding is not fully prevented. A browser context isolates session state, not operating-system resources; it has no container memory cap or enforced network egress policy. Page scripts can execute, and approvals do not guarantee that arbitrary sites are harmless. Add container/network isolation, a DNS-pinning egress proxy, authentication, and trusted rate-limit identities before exposing the service. Test only on sites you are permitted to automate.

Do not supply credentials, personal information, or payment details. Tasks, action arguments, page observations, and screenshots are stored locally without encryption; credential filtering is not comprehensive. Local data is excluded from Git. CAPTCHA bypass and authenticated personal accounts are out of scope.

## Verification

```sh
npm test                 # safety, validation, model contract, token reservation
npm run test:browser     # real Chromium: completion, approval, rejection, cancellation, step limit
npm run lint
npm run build
```

With a server already running:

```sh
npm run test:ui          # desktop/mobile UI, SSE, approval, table, download, history, screenshots
```

`TEST_BASE_URL` can override the UI test's default `http://127.0.0.1:3000`. Browser integration tests use isolated data directories under ignored `artifacts/`. UI smoke tests create a demo run in the running server's history and save screenshots under `artifacts/`.

Live provider calls and the PRD's 15–20 task benchmark suite have not been validated. No success-rate or cost-performance claims are made yet.

## Next milestones

1. Expand observations with accessibility-tree snapshots and schema-validated extraction; improve the conservative approval policy.
2. Move execution to a separate worker; replace local queue/store with BullMQ, Redis, PostgreSQL, and screenshot object storage.
3. Add authentication, per-user budgets/rate limits, isolated browser containers, DNS-pinned network egress, and graceful worker shutdown.
4. Add the benchmark suite, container builds, CI, and AWS deployment described in the PRD.
