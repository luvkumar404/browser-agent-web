# Browser Agent reference

[Quick start](../README.md#quick-start) · [Configuration](#live-ai-runs) · [Tools](#core-loop-tools) · [API](#api) · [Safety](#safety-and-limitations) · [Tests](#verification) · [Benchmark](#reliability-benchmark)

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

Complete [web setup](../README.md#web-setup), set `GEMINI_API_KEY`, and restart the service. Choose **Live**, enter a task and optional start URL, then run it. A simple starting task is “Read example.com and return its title and purpose” with `https://example.com` as the start URL.

| Variable | Default | Purpose |
| --- | --- | --- |
| `GEMINI_API_KEY` | Unset | Required for live model calls; server-side only |
| `GEMINI_MODEL` | `gemini-2.5-flash` | Gemini model supporting function calling (default disables thinking to fit the turn budget) |
| `GEMINI_FALLBACK_MODEL` | Automatic on the Google endpoint | Alternate model on the same endpoint. Set an empty value to disable |
| `MODEL_PRICES_USD` | Built-in rates | JSON object mapping model names to USD per million input and output tokens |
| `GEMINI_BASE_URL` | `https://generativelanguage.googleapis.com/v1beta/openai` | Google Gemini API compatibility endpoint |
| `BROWSER_DATA_DIR` | `.data` | Offline CLI records and screenshots |
| `BROWSER_DENIED_DOMAINS` | Empty | Comma-separated global domain denylist, including subdomains |
| `BROWSER_USER_DAILY_LIMIT` | 20 | Accepted runs per user in a rolling 24 hours |
| `BROWSER_IP_MINUTE_LIMIT` | 10 | Accepted runs from one client address in a rolling minute |

Requests go to Google using its [Gemini API compatibility endpoint](https://ai.google.dev/gemini-api/docs/openai#function-calling), authenticated with your Gemini key. Get a key from [Google AI Studio](https://aistudio.google.com/apikey). Each decision requests one browser action. A schema extraction uses an additional model call within the same run budget. Live runs and the reliability benchmark require a key and may incur charges. Demo and the unit, browser and UI tests need no key.

## Runtime behavior

- Responsive workspace, task composer, exact domain allowlist, and configurable step limit.
- Real Playwright browser session per run, closed on completion, failure, or cancellation.
- Observe → decide → act loop, runtime argument validation, error feedback, repeated-action detection, and bounded model requests.
- Playwright accessibility snapshots with viewport-first headings, visible text, roles, accessible names, state and numeric references. Click, type and select use the current observation’s references. Editable text values are omitted from the tree summary.
- Navigation, click, type, select, scroll, back, screenshot, extraction, waits, approvals, text clarification and finish actions. See the tool details below.
- Short action summaries, action arguments, output, elapsed time, token usage, and screenshot inspection. Hidden model reasoning is not requested or exposed.
- Every live click, text entry and selection requires approval. The prompt flags likely submissions, purchases and destructive controls. A heuristic blocks password and payment fields. Set the approval and reply timeout in Run settings from 5 to 300 seconds. The default is 60 seconds, capped by the remaining run time. Rejection or expiry stops the run.
- Screenshots before approval and after completed actions, plus text, table and JSON results with copy and download controls.
- Owner-scoped PostgreSQL history and replay. Each atomic run snapshot contains steps, approvals and event metadata. Startup fails interrupted runs and expires pending approvals.
- Two concurrent browser runs, a maximum of ten outstanding runs, and a workspace-wide limit of 50 runs per rolling 24 hours.
- Defaults of 25 steps, five minutes, and 30,000 tokens. The model request uses a conservative byte estimate to reserve the next turn’s input and output. The runner tracks reported usage and stores a model cost estimate per call.

## Workspace tools

### Templates and schedules

A template belongs to one Clerk user. Save it from the composer and open **Templates** to load it back into the composer. Reusing a template does not launch a run. Visual consent resets each time. Saving a template never grants approval for actions.

Schedule one occurrence, every 24 hours, or every 7 days. The picker uses your local time. The database stores UTC instants, so daylight saving changes can shift the displayed hour. The server checks due tasks every 15 seconds while running, including while the owner is signed out. It verifies account availability with Clerk and applies normal user, IP, workspace and queue limits. The IP bucket uses the address from schedule creation. Admission and schedule advancement share a database transaction. After downtime, a missed schedule runs once and skips additional missed intervals. Unavailable accounts, quota failures and dispatch errors pause the schedule. Reschedule it from Templates.

Normal execution limits and approval timeouts apply. Check History for prompts. Scheduled runs can incur charges even if nobody is watching. Stop a schedule to prevent future launches. Cancel any run already started separately. Deleting a template removes its schedule.

### History and sharing

Search and filters apply to the owner's run summaries. Clearing history affects all terminal runs, including those hidden by filters. Deletion immediately strips the task, steps, approvals, results and links from PostgreSQL. A minimal accounting record remains for usage and quotas. The server removes authenticated images from Cloudinary in batches of 20 runs every minute and retries failed cleanup. The private image route denies access immediately.

A replay exposes the task, step summaries, tool names, durations, outcomes and final result. Review these fields before creating a link. The replay omits raw tool arguments, intermediate outputs, approval records, screenshot paths and identity fields. Sensitive information could still appear in shared text. Anyone with the link can view it until expiry, replacement, revocation or deletion. The app sends the random token from the URL fragment in a POST body. PostgreSQL stores its hash and a seven-day expiration. Only one link per run is active. To recover a lost link, generate a replacement. Revocation prevents future retrieval and cannot retract copies already seen or downloaded.

### Model fallback and costs

On the standard Gemini endpoint, the fallback is `gemini-3.5-flash-lite` or `gemini-3.1-flash-lite` if the primary is already 3.5 Flash-Lite. A custom endpoint needs an explicit fallback. An empty setting or one matching the primary disables switching. A temporary network error, slow response, HTTP 429 or server error can switch the rest of the run to the alternate model. Both attempts share a 90-second deadline. The primary gets up to 45 seconds when a fallback is available. The model request can be retried without replaying browser actions. The inspector identifies the alternate model.

Usage groups calls by model and run creation date. Estimates multiply token counts by configured rates at execution time. Built-in estimates use [Google's standard Gemini pricing](https://aistudio.google.com/docs/pricing) for supported models. Override them with `MODEL_PRICES_USD` in the environment, for example `{"my-model":[0.30,2.50]}`. Reported counts are preferred. Missing counts use the conservative budget estimate. Older runs and unrecognized models can have unpriced tokens. The dashboard identifies these separately. Free allowances, discounts, caching, storage and hosting are excluded.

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
- `ask_user` with `kind: "clarification"` pauses for a text reply. Replies are stored with the run and sent to the model as data. Each later interaction still requires approval. The default kind is `approval`.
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
| POST | `/api/runs/:id/delete`, `/api/runs/clear` | Remove one terminal run or all terminal history |
| GET, POST | `/api/runs/:id/share` | Inspect expiry or send `{ action: "create" or "revoke" }` |
| POST | `/api/replay` | Read-only public projection with `{ token }` |
| GET | `/api/usage` | Per-run usage records including deleted runs |
| GET, POST | `/api/templates` | List or save `{ name, input }` using run creation fields |
| POST | `/api/templates/:id/schedule` | `{ nextAt, repeat }` with an ISO timestamp or null and once, daily or weekly |
| POST | `/api/templates/:id/delete` | Delete template and stop its schedule |
| GET | `/health` | Database readiness and model configuration status |

`config` accepts `vision` (optional boolean), `maxSteps` (1–50), `allowedDomains` (up to 20 exact hostnames), `tokenBudget` (2,000–100,000), `approvalTimeoutMs` (5,000–300,000), and `timeoutMs` (10,000–300,000). Each SSE `snapshot` event contains the current complete run, allowing reconnection without missing steps. The run also contains a revisioned event log. See the [PRD](../PRD.md) for the planned event model.

Run one Express process per Neon database. The in-memory queue and approval state belong to this process. Start the app using the npm scripts so that Express starts before the UI accepts requests. Existing local records remain outside the web service.

All API routes except the public replay endpoint require a Clerk session issued for `APP_ORIGIN`. Send `Authorization: Bearer <session-token>`, including on SSE requests. Each stream ends on session token expiry or terminal status. The client reconnects with a current token. Screenshot GET requests also accept the same-origin Clerk session cookie for image elements and new tabs. Missing or invalid authentication returns 401. Unknown and other users' runs both return 404. The service signs a 60-second Cloudinary authenticated download only after checking ownership. It proxies JPEG bytes with private, no-store caching. Tokens and signed download URLs are never written to run data.

### Run creation limits

`POST /api/runs` checks user, IP, workspace and queue limits together. Only accepted runs consume quota, including those later cancelled or failed. A full queue or exhausted limit returns HTTP 429 with `Retry-After` in seconds. The workspace cap of 50 runs per day and 10 outstanding runs still applies. Limit overrides must be positive integers. The CLI and benchmark use separate stores.

The IP bucket uses the socket peer and ignores forwarded identity headers. A reverse proxy will share this bucket across its clients. Use a trusted ingress with its own client-based limits in that setup. PostgreSQL stores the Clerk user ID and a hash of the canonical peer IP outside the run snapshot.

## Safety and limitations

The service binds to loopback. For hosted access, terminate HTTPS at a trusted reverse proxy, set the exact public `APP_ORIGIN`, and disable proxy buffering for SSE. Use one replica. Do not run development and production against the same database.

Live Playwright requests check protocols, ports, hostnames, DNS and redirect targets. A loopback proxy per live browser connects only to validated public IPs, including new connections on redirect. Domain allowlists and the operator denylist apply. WebSockets, service workers, downloads, extra pages and non-approved writes are blocked by the browser layer. Use network-level egress restrictions and OS resource isolation as additional defenses before public deployment.

Do not supply credentials, personal information or payment details. Page scripts can execute and approvals cannot guarantee that arbitrary sites are harmless. Task text, replies and observations persist in Neon. Screenshots persist in Cloudinary. There is no automatic retention cleanup. Use only sites you are permitted to automate.

## Verification

```sh
npm test                 # safety, validation, model contract, token reservation
npm run test:browser     # Chromium, CLI, accessibility, waits, approvals, replies and limits
npm run lint
npm run build
```

For service and UI tests use a **dedicated empty local PostgreSQL database**. The suites create and remove fixture runs. Do not use a shared database. Stop the development server first, then run the suites sequentially.

```sh
export TEST_DATABASE_URL=postgresql://localhost/browser_agent_test
DATABASE_URL="$TEST_DATABASE_URL" DIRECT_URL="$TEST_DATABASE_URL" npm run db:migrate
npm run test:service
npm run test:ui
```

The database must already exist. Tests use real Prisma, Express, Clerk signature verification and Chromium. A temporary signing key produces test sessions, the UI test supplies a fixture Clerk browser runtime, and an in-memory image store replaces Cloudinary. The suites bind to loopback ports 34917 and 34918. UI screenshots are saved under `artifacts/`.

## Reliability benchmark

```sh
npm run benchmark
npm run benchmark -- js-price approved-form delayed-variant
```

The [16 tasks](../benchmark/tasks.ts) run sequentially through Chromium and Gemini. All require a configured model key and can incur charges. Twelve use public pages on eight hosts with interactions rejected. Four intercept browser requests and serve test HTML for catalog search, an approved multi-field form and two three-store comparisons. Only the two interactive fixtures approve actions automatically. Each task has a 12-step, 90-second and 30,000-token ceiling. The harness pauses three seconds between cases and stops on a provider quota error.

A pass requires both a successful run and the expected answer or ranked offers. The harness saves an isolated history and `report.json` under `artifacts/benchmark-<timestamp>/`. It exits nonzero below 70% success, on a loop or on provider quota exhaustion. The report lists any unattempted tasks separately. Step medians use successful tasks. Time and token medians include failed attempts and exclude the pause between cases.

| Phase 2 measurement, 2026-12-26 | Passed | Public pages | Fixtures | Median steps | Median time | Median tokens | Loops |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [Initial](../benchmark/results/phase-2-initial.json) | 12/16 (75%) | 9/12 | 3/4 | 1 | 4.43 s | 3,023.5 | 0 |
| [After citation schema changes](../benchmark/results/phase-2.json) | 14/16 (87.5%) | 11/12 | 3/4 | 1 | 5.80 s | 2,683 | 0 |

Both runs used `gemini-3.5-flash-lite`. Three initial failures involved malformed citations. The later run hit a Gemini 503 during `scroll-grid` and a 429 during `delayed-variant`. Both count as failures. After the cooldown and a schema update requiring both product and price on price citations, [both tasks passed separately](../benchmark/results/phase-2-recheck.json). These are individual measurements on mostly short tasks and training sites. Results may change with site content, model behavior or quota.

## Next milestones

Add deployment automation, production monitoring, OS-level browser isolation and release benchmarks.
