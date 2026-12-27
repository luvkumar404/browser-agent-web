# <img src="app/icon.svg" width="34" height="34" alt="" align="absmiddle"> Browser Agent

Run a browser task from a signed-in web workspace or the offline CLI. Watch Chromium work step by step, approve interactions, and export the result as JSON.

[Quick start](#quick-start) · [Tech stack](#tech-stack) · [Architecture](#architecture) · [Folder structure](#folder-structure) · [Reference](docs/reference.md) · [License](#license)

## Quick start

Use Node.js 22 LTS or 24 LTS with npm. Install dependencies and Chromium.

```sh
npm ci
npx playwright install chromium
```

For an offline demo, run `npm run agent -- --demo` and enter `yes` when prompted. The CLI uses its own local directory and needs no cloud accounts for this demo.

### Web setup

1. Add the values from [`.env.example`](.env.example) to the root `.env` or export them in your shell. Preserve existing values. Prisma CLI reads `.env`. The app also loads `.env.local`.
2. Configure a Clerk application with hosted sign-in and a return URL matching `APP_ORIGIN`. Set its publishable key before building and keep the secret key server-side.
3. Use a dedicated Neon PostgreSQL database. Set `DATABASE_URL` to its pooled connection string and `DIRECT_URL` to the direct connection string, both with TLS. Set all three Cloudinary credentials for authenticated image uploads.
4. Apply the migration and start one long-lived process.

```sh
npm run db:migrate
npm run dev
```

Open [127.0.0.1:3000](http://127.0.0.1:3000) or your configured origin and sign in. Choose **Demo → Run** and approve the reading list. The web demo uses database and screenshot storage but requires no model key. **Live** requires `GEMINI_API_KEY` and may incur charges. For production use `npm run build` followed by `npm start`.

Existing local records have no verified owner and stay offline. Use public pages and omit passwords, payment details and personal data. Review [safety and limitations](docs/reference.md#safety-and-limitations) before deploying.

## Workspace tools

- **Account** opens your Clerk profile or signs you out.
- **Save template** keeps a task and its settings. Open **Templates** to reuse it, schedule it once or every 24 hours or 7 days, change the schedule, or stop future runs.
- **History** searches task text, websites and template names. Filter by status or mode, delete individual runs, or clear all completed history. Active runs continue.
- **Share replay** on a completed run lets you preview a read-only replay and create a seven-day link. Anyone with the link can view the task, step summaries and result. Screenshots and raw browser actions stay private. Revoke access from the same dialog.
- **Usage** shows per-model input and output tokens and estimated USD costs for seven days, 30 days or all time. Deleting history preserves these totals.

For existing installations, run `npm run db:migrate` before starting the updated server. See [workspace behavior](docs/reference.md#workspace-tools) for schedules, fallback models, pricing and deletion.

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

Run a single instance per database. Startup marks unfinished runs failed and expires pending approvals before accepting requests. This Phase 3 design supersedes the distributed service proposal in the original PRD.

## Folder structure

```text
browser-agent-web/
├── app/
│   ├── requests.ts     Clerk-authenticated requests and SSE reconnection
│   ├── page.tsx        Task composer, sidebar, settings, and history
│   ├── inspector.tsx   Browser and result tabs, steps, and approvals
│   └── ui.tsx          Shared controls and status indicators
├── server.ts           Express + Next.js startup and shutdown
├── server/             API, Clerk, job state, database and private media
├── prisma/             PostgreSQL schema and migrations
├── lib/                Agent loop, browser, model, safety, validation and CLI storage
├── benchmark/          Task suite, scoring, and recorded results
├── docs/               Reference, icons and historical local architecture diagram
├── public/             Static assets and locally hosted Fustat fonts
├── tests/              Unit, browser integration, and UI smoke tests
├── cli.ts              Terminal entry point
├── .env.example        Configuration template
└── PRD.md              Product requirements and roadmap
```

The CLI uses `.data/cli/` by default. Tests and benchmarks write to `artifacts/`. Git ignores both directories.

## Tests and benchmarks

```sh
npm test                 # Unit tests
npm run test:browser     # Chromium integration tests
npm run test:service     # Requires an empty, migrated local TEST_DATABASE_URL
npm run test:ui          # Same requirement, starts its own server
npm run lint
npm run build
```

The [Phase 2 benchmark](benchmark/results/phase-2.json) passed **14 of 16 tasks (87.5%)** across 12 public-page tasks and four controlled fixtures. Both provider errors count as failures. Running `npm run benchmark` uses the configured Gemini key.

[CLI options](docs/reference.md#run-from-the-terminal) · [Environment variables](docs/reference.md#live-ai-runs) · [API endpoints](docs/reference.md#api) · [Rate limits](docs/reference.md#run-creation-limits) · [Benchmark methodology](docs/reference.md#reliability-benchmark)

## License

This repository does not currently specify a project-wide license.

[Font and icon credits](docs/icons/README.md) cover the bundled third-party assets.
