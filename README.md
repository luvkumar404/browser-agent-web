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

## Run from the terminal

The CLI runs the same browser loop as the web app. It starts Chromium directly and works with the web server stopped.

```sh
npm run agent -- --demo
npm run agent -- --help
npm run --silent agent -- "Extract the first MDN blog article title and date as JSON" \
  --url https://developer.mozilla.org/en-US/blog/ --allow developer.mozilla.org --max-steps 8
```

For the demo, enter `yes` when prompted to save the local sample list. For live runs, configure Gemini as described below. Repeat `--allow` for multiple exact hosts. The CLI supports `--max-steps`, `--timeout-ms`, `--approval-ms` and `--token-budget` with the same bounds as the API. Press Ctrl+C to cancel. Only `y` or `yes` approves a browser action. Questions accept replies of up to 1,000 characters. Avoid secrets in both tasks and replies.

Use `npm run --silent agent` for machine-readable JSON on stdout. Progress and questions go to stderr. The command exits with 0 on success, 1 on failure and 130 on cancellation. Each invocation stores its own run under `BROWSER_DATA_DIR/cli/<run-id>/` so startup recovery cannot interrupt web runs. CLI runs have independent histories and do not participate in the web server's queue or daily limit.

## Live AI runs

Copy `.env.example` to `.env.local`, set `GEMINI_API_KEY`, and restart Next.js. Choose **Live agent**, enter a task and optional start URL, then run it. A simple starting task is “Read example.com and return its title and purpose” with `https://example.com` as the start URL.

| Variable | Default | Purpose |
| --- | --- | --- |
| `GEMINI_API_KEY` | Unset | Required for live model calls; server-side only |
| `GEMINI_MODEL` | `gemini-2.5-flash` | Gemini model supporting function calling (default disables thinking to fit the turn budget) |
| `GEMINI_BASE_URL` | `https://generativelanguage.googleapis.com/v1beta/openai` | Google Gemini API compatibility endpoint |
| `BROWSER_DATA_DIR` | `.data` | Local records and screenshots |
| `BROWSER_DENIED_DOMAINS` | Empty | Comma-separated global domain denylist, including subdomains |

Requests go to Google using its [Gemini API compatibility endpoint](https://ai.google.dev/gemini-api/docs/openai#function-calling), authenticated with your Gemini key. Get a key from [Google AI Studio](https://aistudio.google.com/apikey). Each decision requests one browser action. A schema extraction uses an additional model call within the same run budget. Live model execution requires your own key and incurs provider charges. The guided demo and automated tests need no key.

## Implemented

- Responsive workspace, task composer, exact domain allowlist, and configurable step limit.
- Real Playwright browser session per run, closed on completion, failure, or cancellation.
- Observe → decide → act loop, runtime argument validation, error feedback, repeated-action detection, and bounded model requests.
- Playwright accessibility snapshots with viewport-first headings, visible text, roles, accessible names, state and numeric references. Click, type and select use the current observation’s references. Editable text values are omitted from the tree summary.
- Navigation, click, type, select, scroll, back, screenshot, extraction, waits, approvals, text clarification and finish actions. See the tool details below.
- Short action summaries, action arguments, output, elapsed time, token usage, and screenshot inspection. Hidden model reasoning is not requested or exposed.
- Every live click, text entry and selection requires approval. The prompt flags likely submissions, purchases and destructive controls. A heuristic blocks password and payment fields. Set the approval and reply timeout in Run settings from 5 to 300 seconds. The default is 60 seconds, capped by the remaining run time. Rejection or expiry stops the run.
- Screenshots before approval and after completed actions; final JSON/table/text rendering, copy, and download.
- Local history and replay, atomic per-run file writes, and explicit failure of interrupted runs after a process restart.
- Two concurrent local runs, a maximum of ten outstanding runs, and a workspace-wide limit of 50 runs per rolling 24 hours.
- Defaults of 25 steps, five minutes, and 30,000 tokens. The model request uses a conservative byte estimate to reserve the next turn's input/output; reported usage is accumulated. Dollar costs are not calculated.

## Phase 2 reliability

- The runner retries explicit GET navigation once on selected temporary network errors and HTTP 502, 503 or 504. It checks the destination on each attempt. It rechecks blank or changing pages once after 700 ms without reloading. The retry logic never repeats a click, submission or approval.
- The next model turn receives step errors and page issues. Three identical proposed actions within five turns stop the run when the URL, scroll position and observed text match. The inspector shows retries and failure codes. Both the API and CLI expose `failureCode`. The API returns the explanation in `failureReason` and the CLI uses `error`.
- For recognized current-information tasks, the runner requires quotes from readable pages visited in this run. An article returned as `{title,link,date}` can also be checked against a headline link and nearby date. Blocked and blank pages cannot serve as sources. A rejected answer goes back to the model for correction if budget remains. A second rejected answer stops the run.
- For recognized product price requests, the runner checks the product and currency amount in each excerpt. Comparisons require at least two distinct seller hostnames, or three when explicitly requested. The runner ranks same-product, same-currency offers and reports the lowest cited price. Sources appear alongside the result and in copied or downloaded JSON as `{result,sources}`.

These checks use English keywords, common currency formats and text matching. They can miss valid results, especially on dynamic pages or for variants and financing. Matching a quote cannot establish that every claim follows from it, that an article is the newest anywhere, or that different hostnames represent independent sellers. Inspect the links and excerpts before relying on a result.

## Core loop tools

- `extract` accepts a JSON Schema in `args.schema`. The agent sends the current observation to a dedicated extraction function and validates the response locally. A mismatch becomes a step error for the next decision. Validation checks structure and types. Factual accuracy still depends on the source and model. The original `fields` form remains available for unstructured page observations.
- Supported schema types include object, array, string, integer, number, boolean and null. Objects take `properties`, optional `required` and boolean `additionalProperties`. Arrays require `items`. String enums, length limits, array size limits and numeric bounds are supported. Schemas allow six nested levels and 6,000 characters. References, regular expressions and composition keywords are excluded.
- `wait_for` supports visible text, a visible element by observed ID or accessible role and optional name, and navigation to an exact URL or the next URL change. Waits default to 5 seconds and accept `timeoutMs` from 100 to 10,000.
- `ask_user` with `kind: "clarification"` pauses for a text reply. Replies are stored locally and sent to the model as data. Each later interaction still requires approval. The default kind is `approval`.
- Visual analysis is off by default. Enable it for one live run in Run settings or with `--vision`. Only a requested `screenshot` action attaches a viewport image to the next decision. Inputs, text areas, selects, editable regions and iframes are masked on shared captures. Other visible content can still reach Gemini. Use public pages only. The request reserves an estimated 4,096 tokens for the image.

Example action arguments

```json
[
  {"tool":"extract","args":{"schema":{"type":"object","properties":{"title":{"type":"string"}},"required":["title"],"additionalProperties":false}},"summary":"Read the article title"},
  {"tool":"wait_for","args":{"condition":"element","role":"button","name":"Continue"},"summary":"Wait for the next button"},
  {"tool":"wait_for","args":{"condition":"navigation","url":"https://example.com/results"},"summary":"Wait for the results page"},
  {"tool":"ask_user","args":{"kind":"clarification","question":"Which city should I use?"},"summary":"Confirm the city"}
]
```

## API

| Method | Route | Purpose |
| --- | --- | --- |
| POST | `/api/runs` | `{ task, startUrl?, mode?: "live" or "demo", config? }` |
| GET | `/api/runs` | History summaries |
| GET | `/api/runs/:id` | Complete run and steps |
| GET | `/api/runs/:id/events` | SSE snapshots, revision IDs, and heartbeat comments |
| POST | `/api/runs/:id/cancel` | Cancel and close the browser |
| POST | `/api/runs/:id/approvals/:approvalId` | `{ decision: "approved" or "rejected", answer?: string }` (answer required only for approved clarifications) |
| GET | `/api/runs/:id/screenshots/:index` | Recorded screenshot |
| GET | `/health` | Local store readiness and model configuration status |

`config` accepts `vision` (optional boolean), `maxSteps` (1–50), `allowedDomains` (up to 20 exact hostnames), `tokenBudget` (2,000–100,000), `approvalTimeoutMs` (5,000–300,000), and `timeoutMs` (10,000–300,000). Each SSE `snapshot` event contains the current complete run, allowing reconnection without missing steps. The run also contains a revisioned event log. This is a simpler first transport than the PRD's separate named incremental event payloads.

Runs are shared across this one local workspace; there are no user accounts or per-user ownership checks. The queue is not a durable job broker. Use one long-lived Node.js process and one data directory; serverless hosting and multiple replicas are unsupported.

## Safety and limitations

The dev and production scripts bind to loopback. Keep this MVP local; it is not ready for public deployment.

URL checks block non-web protocols, credentials in URLs, nonstandard ports, local hostnames, and private/reserved IPv4 and IPv6 addresses. DNS is checked for browser requests and redirect targets; optional exact hostname allowlists and a denylist apply. WebSockets, service workers, downloads, extra pages, and non-approved non-GET requests are blocked. Page content is framed as untrusted data in the model prompt.

These checks are defense in depth, not a network sandbox. DNS validation and the browser's actual connection are separate operations, so DNS rebinding is not fully prevented. A browser context isolates session state, not operating-system resources; it has no container memory cap or enforced network egress policy. Page scripts can execute, and approvals do not guarantee that arbitrary sites are harmless. Add container/network isolation, a DNS-pinning egress proxy, authentication, and trusted rate-limit identities before exposing the service. Test only on sites you are permitted to automate.

Do not supply credentials, personal information, or payment details. Tasks, action arguments, page observations, and screenshots are stored locally without encryption; credential filtering is not comprehensive. Local data is excluded from Git. CAPTCHA bypass and authenticated personal accounts are out of scope.

## Verification

```sh
npm test                 # safety, validation, model contract, token reservation
npm run test:browser     # Chromium, CLI, accessibility, waits, approvals, replies and limits
npm run lint
npm run build
```

With a server already running:

```sh
npm run test:ui          # desktop/mobile UI, SSE, approval, table, download, history, screenshots
```

`TEST_BASE_URL` can override the UI test's default `http://127.0.0.1:3000`. Browser integration tests use isolated data directories under ignored `artifacts/`. UI smoke tests create a demo run in the running server's history and save screenshots under `artifacts/`.

Individual live calls have been tested. The PRD's 15–20 task benchmark suite is still pending. No success-rate or cost-performance claims are made yet.

## Next milestones

1. Expand live reliability testing across retailers, product variants, search providers and dynamic pages.
2. Move execution to a separate worker; replace local queue/store with BullMQ, Redis, PostgreSQL, and screenshot object storage.
3. Add authentication, per-user budgets/rate limits, isolated browser containers, DNS-pinned network egress, and graceful worker shutdown.
4. Add the benchmark suite, container builds, CI, and AWS deployment described in the PRD.
