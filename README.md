# <img src="app/icon.svg" width="34" height="34" alt="" align="absmiddle"> Browser Agent

Give Browser Agent a task in plain language, review the actions it proposes in Chromium, and export the result as JSON. Use the CLI for a single task or the web workspace to inspect screenshots, schedule runs and share replays.

[Quick start](#quick-start) · [Live tasks](#live-tasks) · [Web setup](#web-setup) · [Workspace tools](#workspace-tools) · [Architecture](#architecture) · [Tests](#tests-and-benchmarks) · [Reference](docs/reference.md)

## Quick start

Start with the offline demo. It runs a scripted task against a sample book catalog in Chromium. Once the dependencies are installed, you can run it without a server, cloud accounts or an API key.

From the project root, use Node.js 22 or 24 with npm.

```sh
npm ci
npx playwright install chromium
npm run --silent agent -- --demo
```

At `Approve? [y/N]`, enter `yes` to save the reading list for this demo session. A successful run takes five steps and returns the three highest-rated books in `result.books`, each with a title, price and rating.

The CLI writes JSON to stdout and progress and prompts to stderr. It saves records and screenshots under `.data/cli/<run-id>/` by default. Press Ctrl+C to cancel. See [CLI options](docs/reference.md#run-from-the-terminal) for timeouts, budgets and exit codes.

## Live tasks

Set `GEMINI_API_KEY` in your shell or the project's `.env.local`. The CLI can run live tasks without the web setup. Live requests send page observations to Gemini and may incur charges.

```sh
npm run --silent agent -- "Return the page title and a one-sentence summary" \
  --url https://example.com --allow example.com --max-steps 8
```

Repeat `--allow` for each exact hostname the task needs. Live clicks, text entry and selections pause for approval. Rejecting an action or letting the prompt expire stops the run. The default approval window is 60 seconds.

Use public pages you have permission to automate. Keep credentials, payment details and personal data out of tasks and replies. Visual analysis is off by default. Enabling `--vision` or **Allow visual analysis for this run** lets Gemini receive requested screenshots. See [model settings](docs/reference.md#live-ai-runs) and [safety and limitations](docs/reference.md#safety-and-limitations).

## Web setup

Install the dependencies and Chromium as shown in [Quick start](#quick-start). The web workspace uses Clerk, PostgreSQL and Cloudinary even in **Demo** mode. Only **Live** needs a Gemini key.

Use [`.env.example`](.env.example) as a template for the root `.env` file. If it already exists, add the missing values. Prisma CLI reads `.env` or exported variables. The app also loads `.env.local`.

| Service | Configuration |
| --- | --- |
| Web server | Set `APP_ORIGIN` to the browser origin. The default is `http://127.0.0.1:3000`. For local HTTP development, the server accepts both `127.0.0.1` and `localhost` on that port. Production accepts only the configured origin. |
| Clerk | Configure Clerk for that origin. Set `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` before building and keep `CLERK_SECRET_KEY` on the server. |
| Neon PostgreSQL | Use a dedicated database with TLS. Set `DATABASE_URL` to the pooled connection string and `DIRECT_URL` to the direct connection string for migrations. |
| Cloudinary | Set `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` and `CLOUDINARY_API_SECRET` for authenticated screenshot storage. |

Apply migrations before the first start and after pulling schema changes.

```sh
npm run db:migrate
npm run dev
```

Open [Browser Agent](http://127.0.0.1:3000) or your configured origin. Choose **Log in** or **Sign up** on the landing page to open the account form. Signed-in users go straight to the workspace.

In the workspace, choose **Demo → Run**, review the screenshot and select **Approve action**. Open **Result → JSON** to download the reading list. The landing page’s **Watch demo** button plays a sample hotel search locally.

To check database connectivity, open [`/health`](http://127.0.0.1:3000/health). Expect `"status": "ok"`. The `modelConfigured` field indicates whether a Gemini key is present. Restart the server after adding the key.

## Workspace tools

- **Account** opens your Clerk profile or signs you out.
- **Run settings** controls the step limit, approval timeout, allowed domains and visual analysis. Runs default to 25 steps, five minutes and 30,000 tokens.
- **Save template** keeps a task and its settings. Open **Templates** to reuse it or schedule it once, every 24 hours or every 7 days. Schedules can run while you're signed out. Open **History** to respond to prompts before they expire.
- **History** searches tasks, websites and template names. **Clear history** removes all finished runs, including those hidden by filters. Active runs continue.
- **Share replay** on a completed run lets you preview a read-only replay and create a seven-day link. Anyone with the link can view the task, step summaries and result. Screenshots and raw browser actions stay private. Revoke access from the same dialog.
- **Usage** shows per-model input and output tokens and estimated USD costs for seven days, 30 days or all time. Deleting history preserves these totals.

See [workspace behavior](docs/reference.md#workspace-tools) for schedules, fallback models, pricing and deletion.

## Tech stack

| Technology | Role |
| --- | --- |
| Express 5 and Clerk | Authenticated API and server-sent events (SSE) |
| Prisma and Neon | PostgreSQL run snapshots, ownership and quotas |
| Cloudinary | Authenticated screenshots with temporary signed downloads |
| <img src="docs/icons/nextdotjs.svg" width="24" height="24" alt="" align="absmiddle"> **Next.js 16** | App Router and workspace UI |
| <img src="docs/icons/react.svg" width="24" height="24" alt="" align="absmiddle"> **React 19** | Task composer, approvals, browser preview, and history |
| <img src="docs/icons/typescript.svg" width="24" height="24" alt="" align="absmiddle"> **TypeScript** | Shared types for runs, actions, steps, and results |
| <img src="docs/icons/nodedotjs.svg" width="24" height="24" alt="" align="absmiddle"> **Node.js** | Single process, bounded in-memory queue and CLI |
| <img src="docs/icons/playwright.svg" width="24" height="24" alt="" align="absmiddle"> **Playwright** | Chromium sessions, accessibility snapshots, actions, and screenshots |
| <img src="docs/icons/googlegemini.svg" width="24" height="24" alt="" align="absmiddle"> **Google Gemini** | Action selection and structured extraction in Live mode |
| <img src="docs/icons/zod.svg" width="24" height="24" alt="" align="absmiddle"> **Zod** | Validation of run requests, tool arguments, and extraction schemas |
| <img src="docs/icons/eslint.svg" width="24" height="24" alt="" align="absmiddle"> **ESLint** | Static checks alongside the Node.js test runner and Playwright tests |

## Architecture

1. **Start a run.** Express verifies the Clerk session and checks admission limits in a PostgreSQL transaction. An in-process queue allows two concurrent Playwright tasks across all users.
2. **Review steps.** The runner saves each revision in Neon and emits SSE snapshots to the owner. The UI sends a fresh Clerk bearer token when reconnecting. Sensitive actions pause for approval.
3. **Replay results.** Express checks ownership before retrieving screenshots through short-lived signed Cloudinary URLs. Only the image bytes reach the browser. Run history, approvals, cancellation and results use the same ownership checks.

**Run one server process per database.** The queue and pending approvals live in memory. On startup the server marks unfinished runs as failed and expires pending approvals. Use separate databases for development and production.

For production, run `npm run build` followed by `npm start`. Both development and production use the custom Express server. It listens on loopback. For hosted access, set the public `APP_ORIGIN`, terminate HTTPS at a trusted reverse proxy and disable buffering for SSE. Review the [deployment precautions](docs/reference.md#safety-and-limitations) before exposing the service.

## Folder structure

```text
browser-agent-web/
├── app/                Workspace, run inspector, history, templates and replay
├── server.ts           Express + Next.js startup and shutdown
├── server/             API, authentication, queue, scheduler and private media
├── prisma/             PostgreSQL schema and migrations
├── lib/                Agent loop, browser, model, safety, validation and CLI storage
├── benchmark/          Task suite, scoring, and recorded results
├── docs/               Reference, icons and historical local architecture diagram
├── public/             Static assets and locally hosted Fustat fonts
├── tests/              Unit, browser integration, and UI smoke tests
├── cli.ts              Terminal entry point
└── .env.example        Configuration template
```

Git ignores local run data in `.data/`, test and benchmark output in `artifacts/`, and local agent tools in `.agents/`.

## Tests and benchmarks

```sh
npm test                 # Unit tests
npm run test:browser     # Chromium integration tests
npm run lint
npm run build
```

For `npm run test:service` and `npm run test:ui`, stop the development server and follow the [test database setup](docs/reference.md#verification). Both suites require a dedicated, empty, migrated local PostgreSQL database. Run them one at a time.

The [recorded benchmark](benchmark/results/phase-2.json) passed **14 of 16 tasks (87.5%)** with `gemini-3.5-flash-lite` on December 26, 2026. It passed 11 of 12 public-page tasks and 3 of 4 controlled fixtures. Both provider errors counted as failures. Running `npm run benchmark` makes live model calls and may incur charges.

[API endpoints](docs/reference.md#api) · [Rate limits](docs/reference.md#run-creation-limits) · [Benchmark methodology](docs/reference.md#reliability-benchmark)

## License

This repository does not currently specify a project-wide license.

[Font and icon credits](docs/icons/README.md) cover the bundled third-party assets.
