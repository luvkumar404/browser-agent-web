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

Choose **Demo**, then **Run**. The demo drives an actual browser through a bundled book catalog, sorts the books, extracts the highest-rated entries, pauses before saving the reading list, and returns a table. Approve within 60 seconds. Sample prices and ratings are illustrative; the action plan is scripted and does not use an LLM or access a real bookstore.

Use **Settings** to set the step limit. During a run, **Browser** shows the latest screenshot and **Result** shows the answer. **Stop** preserves the recorded steps and screenshots. Open a run in **History** to replay it, or choose **Reuse task** to start from its settings. Visual analysis always requires a fresh opt-in.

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

Copy `.env.example` to `.env.local`, set `GEMINI_API_KEY`, and restart Next.js. Choose **Live**, enter a task and optional start URL, then run it. A simple starting task is “Read example.com and return its title and purpose” with `https://example.com` as the start URL.

| Variable | Default | Purpose |
| --- | --- | --- |
| `GEMINI_API_KEY` | Unset | Required for live model calls; server-side only |
| `GEMINI_MODEL` | `gemini-2.5-flash` | Gemini model supporting function calling (default disables thinking to fit the turn budget) |
| `GEMINI_BASE_URL` | `https://generativelanguage.googleapis.com/v1beta/openai` | Google Gemini API compatibility endpoint |
| `BROWSER_DATA_DIR` | `.data` | Local records and screenshots |
| `BROWSER_DENIED_DOMAINS` | Empty | Comma-separated global domain denylist, including subdomains |
| `BROWSER_PROXY_SECRET` | Empty | Enable trusted proxy identities on run creation. Use a random shared secret of at least 32 characters |
| `BROWSER_USER_DAILY_LIMIT` | 50 locally, 20 behind proxy | Accepted runs per user in a rolling 24 hours |
| `BROWSER_IP_MINUTE_LIMIT` | 10 | Accepted runs from one client address in a rolling minute |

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

- The runner retries explicit GET navigation once on selected temporary network errors and HTTP 502, 503 or 504. It checks the destination on each attempt. For DNS64, a translated address in `64:ff9b::/96` requires a matching public IPv4 answer. Every address must pass the check.
- Blank, changing and loading pages get up to four fresh observations after delays of 250, 500, 1,000 and 1,500 ms. The runner recognizes loading text, visible busy regions and indeterminate progress bars. Price tasks also wait through the first three delays for a price to appear. The inspector records `observationRetries`. A page still marked as loading cannot supply evidence.
- The runner checks the control again after approval. If its observed ID, label, role, link, options or state changed, the model must choose again and obtain fresh approval. Observation retries never reload a page or replay a click, submission or approval.
- The next model turn receives step errors and page issues. Three identical proposed actions within five turns stop the run when the URL, scroll position and observed text match. The inspector shows retries and failure codes. Both the API and CLI expose `failureCode`. The API returns the explanation in `failureReason` and the CLI uses `error`.
- For recognized current-information tasks, the runner requires quotes from readable pages visited in this run. An article returned as `{title,link,date}` can also be checked against a headline link and nearby date. Blocked and blank pages cannot serve as sources. A rejected answer goes back to the model for correction if budget remains. A second rejected answer stops the run.
- For recognized product price requests, the runner prioritizes excerpts near the requested item, checks the product and currency amount, and checks a single requested GB or TB capacity independently of the model number. Comparisons require at least two distinct seller hostnames, or three when explicitly requested. The runner ranks same-product, same-currency offers and reports the lowest cited price. Sources appear alongside the result and in copied or downloaded JSON as `{result,sources}`.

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

### Run creation limits

`POST /api/runs` checks user, IP, workspace and queue limits together. Only accepted runs consume quota, including those later cancelled or failed. A full queue or exhausted limit returns HTTP 429 with `Retry-After` in seconds. The workspace cap of 50 runs per day and 10 outstanding runs still applies. Limit overrides must be positive integers. The CLI and benchmark use separate stores.

By default the loopback server uses one local user and IP. It ignores caller-supplied identity and forwarding headers. For distinct users, set `BROWSER_PROXY_SECRET` on the server and a trusted authenticating reverse proxy. Restrict direct server access and have the proxy **overwrite** these three headers on every run creation request.

| Header | Value supplied by the proxy |
| --- | --- |
| `X-Browser-Proxy-Secret` | Shared secret, never sent to the browser |
| `X-Authenticated-User` | Stable, opaque user ID of up to 160 characters |
| `X-Real-IP` | One verified IPv4 or IPv6 client address |

With proxy mode enabled, missing or invalid identities are rejected. IPv4-mapped IPv6 addresses share the IPv4 bucket. Hashed quota keys persist with the run on disk and stay out of API responses and SSE. Existing records without keys count toward workspace limits. The proxy configuration covers run creation only. History, approvals and screenshots still share one workspace.

## Safety and limitations

The dev and production scripts bind to loopback. Keep this MVP local; it is not ready for public deployment.

URL checks block non-web protocols, credentials in URLs, nonstandard ports, local hostnames, and private/reserved IPv4 and IPv6 addresses. DNS is checked for browser requests and redirect targets; optional exact hostname allowlists and a denylist apply. WebSockets, service workers, downloads, extra pages, and non-approved non-GET requests are blocked. Page content is framed as untrusted data in the model prompt.

DNS validation and the browser's actual connection are separate operations, so DNS rebinding is not fully prevented. A browser context isolates session state but has no container memory cap or enforced network egress policy. Page scripts can execute, and approvals do not guarantee that arbitrary sites are harmless. Add container/network isolation, a DNS-pinning egress proxy, authentication and run ownership before exposing the service. Test only on sites you are permitted to automate.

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

`TEST_BASE_URL` can override the UI test's default `http://127.0.0.1:3000`. Browser integration tests use isolated data directories under ignored `artifacts/`. UI smoke tests create two demo runs in the running server's history and save screenshots under `artifacts/`.

## Reliability benchmark

```sh
npm run benchmark
npm run benchmark -- js-price approved-form delayed-variant
```

The [16 tasks](benchmark/tasks.ts) run sequentially through Chromium and Gemini. All require a configured model key and can incur charges. Twelve use public pages on eight hosts with interactions rejected. Four intercept browser requests and serve test HTML for catalog search, an approved multi-field form and two three-store comparisons. Only the two interactive fixtures approve actions automatically. Each task has a 12-step, 90-second and 30,000-token ceiling. The harness pauses three seconds between cases and stops on a provider quota error.

A pass requires both a successful run and the expected answer or ranked offers. The harness saves an isolated history and `report.json` under `artifacts/benchmark-<timestamp>/`. It exits nonzero below 70% success, on a loop or on provider quota exhaustion. The report lists any unattempted tasks separately. Step medians use successful tasks. Time and token medians include failed attempts and exclude the pause between cases.

| Phase 2 measurement, 2026-12-26 | Passed | Public pages | Fixtures | Median steps | Median time | Median tokens | Loops |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [Initial](benchmark/results/phase-2-initial.json) | 12/16 (75%) | 9/12 | 3/4 | 1 | 4.43 s | 3,023.5 | 0 |
| [After citation schema changes](benchmark/results/phase-2.json) | 14/16 (87.5%) | 11/12 | 3/4 | 1 | 5.80 s | 2,683 | 0 |

Both runs used `gemini-3.5-flash-lite`. Three initial failures involved malformed citations. The later run hit a Gemini 503 during `scroll-grid` and a 429 during `delayed-variant`. Both count as failures. After the cooldown and a schema update requiring both product and price on price citations, [both tasks passed separately](benchmark/results/phase-2-recheck.json). These are individual measurements on mostly short tasks and training sites. Results may change with site content, model behavior or quota.

## Next milestones

1. Move execution to a separate worker and replace local storage and quota accounting with shared service infrastructure.
2. Add authentication, ownership checks, isolated browser containers, DNS-pinned network egress and graceful worker shutdown.
3. Add container builds, CI and AWS deployment, and track benchmark results per release.
