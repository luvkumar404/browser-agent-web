# <img src="app/icon.svg" width="34" height="34" alt="" align="absmiddle"> Browser Agent

Run a browser task from a local web app or the command line. Watch Chromium work step by step, approve interactions, and export the result as JSON.

[Quick start](#quick-start) · [Tech stack](#tech-stack) · [Architecture](#architecture) · [Folder structure](#folder-structure) · [Reference](docs/reference.md) · [License](#license)

## Quick start

Use **Node.js 22+** and **npm**. From the repository root, run these commands.

```sh
npm ci
npx playwright install chromium
npm run dev
```

Open [127.0.0.1:3000](http://127.0.0.1:3000).

- **Demo** · Choose **Demo → Run** and approve the reading list when prompted. The scripted task uses a sample book catalog and needs no API key.
- **Live** · Copy [`.env.example`](.env.example) to `.env.local`, set `GEMINI_API_KEY`, and restart the server. Choose **Live**, enter a task and an optional website, then select **Run**. Gemini usage may incur charges.
- **CLI** · Run `npm run agent -- --demo` and enter `yes` when prompted. The CLI works with the web server stopped.

Try a live task on [example.com](https://example.com) with the prompt “Return the page title and the destination of its main link.”

> **Keep this workspace local.** Runs share one history. Tasks and screenshots are stored unencrypted on disk. Use public pages and leave out passwords, payment details, and personal data. [Safety and limitations](docs/reference.md#safety-and-limitations)

## Tech stack

| Technology | Role |
| --- | --- |
| <img src="docs/icons/nextdotjs.svg" width="24" height="24" alt="" align="absmiddle"> **Next.js 16** | App Router, API endpoints, and server-sent events (SSE) |
| <img src="docs/icons/react.svg" width="24" height="24" alt="" align="absmiddle"> **React 19** | Task composer, approvals, browser preview, and history |
| <img src="docs/icons/typescript.svg" width="24" height="24" alt="" align="absmiddle"> **TypeScript** | Shared types for runs, actions, steps, and results |
| <img src="docs/icons/nodedotjs.svg" width="24" height="24" alt="" align="absmiddle"> **Node.js** | Server runtime, in-process queue, CLI, and local file storage |
| <img src="docs/icons/playwright.svg" width="24" height="24" alt="" align="absmiddle"> **Playwright** | Chromium sessions, accessibility snapshots, actions, and screenshots |
| <img src="docs/icons/googlegemini.svg" width="24" height="24" alt="" align="absmiddle"> **Google Gemini** | Action selection and structured extraction in Live mode |
| <img src="docs/icons/zod.svg" width="24" height="24" alt="" align="absmiddle"> **Zod** | Validation of run requests, tool arguments, and extraction schemas |
| <img src="docs/icons/eslint.svg" width="24" height="24" alt="" align="absmiddle"> **ESLint** | Static checks alongside the Node.js test runner and Playwright tests |

## Architecture

![The web app sends tasks through the Next.js API and queue. The CLI calls the same agent loop directly. The loop uses a demo script or Gemini, controls Chromium through Playwright, and saves steps and screenshots locally.](docs/architecture.png)

[View full-size diagram](docs/architecture.png) · [Editable Excalidraw file](docs/architecture.excalidraw)

To edit the diagram, download the `.excalidraw` file and open it in [Excalidraw](https://excalidraw.com/).

1. **Start a run.** The API checks limits before adding a task to the queue. Up to two web runs execute at once. The CLI calls the runner directly and keeps its own history.
2. **Choose and execute an action.** The runner reads the page, validates the next action, and asks for approval before live clicks, typing, or selections. The default limits are 25 steps, five minutes, and 30,000 tokens.
3. **Review the outcome.** The server streams run snapshots to the UI. **Stop** keeps recorded steps and screenshots. Open **History** to replay a run or **Result** to copy or download its output.

The web app runs in one long-lived Node.js process. The [PRD](PRD.md#10-system-architecture) describes the planned migration to a separate API, workers, Redis, PostgreSQL, and S3.

## Folder structure

```text
browser-agent-web/
├── app/
│   ├── api/runs/       Run creation, history, events, approvals, cancellation, screenshots
│   ├── health/         Service readiness and model configuration
│   ├── page.tsx        Task composer, sidebar, settings, and history
│   ├── inspector.tsx   Browser and result tabs, steps, and approvals
│   └── ui.tsx          Shared controls and status indicators
├── lib/                Agent loop, browser, model, safety, validation, and storage
├── benchmark/          Task suite, scoring, and recorded results
├── docs/               Excalidraw source, diagram preview, icons, and reference
├── public/             Static assets and locally hosted Fustat fonts
├── tests/              Unit, browser integration, and UI smoke tests
├── cli.ts              Terminal entry point
├── .env.example        Configuration template
└── PRD.md              Product requirements and roadmap
```

The app creates `.data/` for run records and screenshots by default. Tests and benchmarks write to `artifacts/`. Git ignores both directories.

## Tests and benchmarks

```sh
npm test                 # Unit tests
npm run test:browser     # Chromium integration tests
npm run test:ui          # UI smoke tests with the server running
npm run lint
npm run build
```

The [Phase 2 benchmark](benchmark/results/phase-2.json) passed **14 of 16 tasks (87.5%)** across 12 public-page tasks and four controlled fixtures. Both provider errors count as failures. Running `npm run benchmark` uses the configured Gemini key.

[CLI options](docs/reference.md#run-from-the-terminal) · [Environment variables](docs/reference.md#live-ai-runs) · [API endpoints](docs/reference.md#api) · [Rate limits](docs/reference.md#run-creation-limits) · [Benchmark methodology](docs/reference.md#reliability-benchmark)

## License

This repository does not currently specify a project-wide license.

[Font and icon credits](docs/icons/README.md) cover the bundled third-party assets.
