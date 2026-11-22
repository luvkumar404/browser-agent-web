# Product Requirements Document: Browser Automation Agent

**Author:** Love Kumar Chaudhary
**Status:** Draft v1
**Stack:** TypeScript, Node.js, Express, Playwright, BullMQ, Redis, PostgreSQL, Next.js, Docker, AWS

---

## 1. Overview

A web-based AI agent that completes tasks in a real browser from a natural-language instruction. The user describes a goal ("find the cheapest 1TB SSD on these three sites and return a table"). The agent then repeatedly observes the page, chooses an action, executes it with Playwright, and continues until the goal is met or it fails safely. Every run is streamed live to the user with step-by-step actions and screenshots.

## 2. Problem Statement

Repetitive web tasks (price comparison, form filling, data collection) are tedious, and traditional scripts break whenever a site's layout changes. Existing browser agents are often opaque, unsafe (no isolation or approval gates), and hard to inspect when they fail. This project builds an agent that is reliable, observable, and safe by design.

## 3. Goals

- G1: Complete multi-step web tasks from a single natural-language prompt.
- G2: Show every step live (action, reasoning, screenshot) so runs are fully inspectable.
- G3: Run each task in an isolated, disposable browser sandbox.
- G4: Be deployable as a public service with cost and abuse controls.
- G5: Serve as a portfolio-grade project demonstrating agent design, queues, streaming, and cloud deployment.

## 4. Non-Goals

- Solving CAPTCHAs or bypassing bot protection.
- Logging into the user's personal accounts or storing their credentials (v1).
- Mobile app, browser extension, or multi-tab parallel browsing.
- Fine-tuning or training custom models.

## 5. Target Users

| Persona | Need |
|---|---|
| Developer / recruiter evaluating the demo | Try a task quickly and see how the agent works |
| Power user | Automate repetitive lookups and form filling |
| The author | Showcase fullstack, systems, and AI engineering skills |

## 6. User Stories

1. As a user, I enter a task and optional start URL, and the agent begins working within seconds.
2. As a user, I watch each step (thought, action, screenshot) update live.
3. As a user, I can cancel a run at any time.
4. As a user, I receive a final structured result (text, JSON, or table) and can see the full run history.
5. As a user, I am asked to approve sensitive actions (form submission, purchase-like clicks) before they execute.
6. As an operator, I can set budgets and limits so a run cannot loop forever or burn unlimited tokens.

## 7. Functional Requirements

### 7.1 Agent loop
- FR-1: Run a loop of observe, decide, act until `finish` is called, the step limit is hit, or the run times out.
- FR-2: Use LLM tool calling; each model turn returns exactly one action.
- FR-3: After each action, feed the result (or error) back to the model.
- FR-4: Detect repeated identical actions (loop detection) and force a re-plan or fail.

### 7.2 Page observation
- FR-5: Build a compact snapshot of the page from the accessibility tree and interactive elements, each tagged with a numeric ID (e.g. `[12] button "Search"`).
- FR-6: Include page URL, title, visible text summary, and scroll position.
- FR-7: Truncate snapshots to a token budget, prioritizing viewport content.
- FR-8: Optionally attach a screenshot for visual tasks.

### 7.3 Tools

| Tool | Purpose |
|---|---|
| `navigate(url)` | Go to a URL (allowlist and SSRF checks apply) |
| `click(elementId)` | Click an element |
| `type(elementId, text, submit?)` | Enter text, optionally press Enter |
| `select(elementId, option)` | Choose a dropdown option |
| `scroll(direction, amount)` | Scroll the page |
| `go_back()` | Browser back |
| `extract(schema)` | Extract structured data matching a JSON schema |
| `wait_for(condition, timeoutMs)` | Wait for text, element, or navigation |
| `screenshot()` | Capture the current viewport |
| `ask_user(question)` | Pause and request approval or clarification |
| `finish(result, success)` | End the run with a final answer |

### 7.4 Run management
- FR-9: Create a run via API; runs execute asynchronously via a job queue.
- FR-10: Stream step events to the client (SSE).
- FR-11: Support cancel, with the browser context torn down within 5 seconds.
- FR-12: Persist every run and step for replay.

### 7.5 Approvals (human in the loop)
- FR-13: Actions classified as sensitive (submit form, click buttons matching purchase/delete/confirm patterns, entering data into payment-like fields) pause the run and require explicit approval.
- FR-14: Pending approvals time out after a configurable period and the run fails safely.

### 7.6 Frontend
- FR-15: Task input with optional start URL and settings (max steps, allowed domains).
- FR-16: Live timeline of steps with expandable thought, action, and result.
- FR-17: Screenshot viewer synchronized with the selected step.
- FR-18: Run history page with status, duration, steps, and token cost.
- FR-19: Final result panel with copy and JSON download.

## 8. Non-Functional Requirements

| Area | Requirement |
|---|---|
| Latency | First step event within 5s of run creation (excluding queue wait) |
| Reliability | At least 70% success on the defined benchmark task suite (see Section 12) |
| Isolation | One fresh browser context per run, destroyed on completion |
| Scalability | Workers scale horizontally; concurrency limited per worker (default 2) |
| Observability | Structured logs, per-step timing, token usage, error classification |
| Cost control | Per-run token budget and per-user daily run cap |
| Availability | Health endpoints for API and worker; graceful shutdown that finishes or cancels in-flight runs |

## 9. Safety and Security

- **SSRF protection:** block private/loopback/link-local IP ranges and cloud metadata endpoints; resolve DNS before navigation and re-check after redirects.
- **Domain controls:** optional per-run allowlist and a global denylist.
- **No credential storage:** credentials are never placed in prompts or logs in v1.
- **Prompt injection defense:** treat page content as untrusted data; system prompt states that page text is never an instruction; sensitive actions always require approval regardless of page content.
- **Downloads and file access:** downloads blocked by default; no access to the local filesystem from the browser.
- **Resource limits:** max steps (default 25), max run time (default 5 min), memory cap per browser container.
- **Rate limiting:** per-IP and per-user limits on run creation.
- **Secrets:** API keys in environment variables or AWS Secrets Manager only.

## 10. System Architecture

```
Next.js UI (SSE)
      |
Express API  ---- PostgreSQL (runs, steps, approvals)
      |
  BullMQ queue (Redis)  <---- pub/sub for live events
      |
Worker (Docker, Playwright Chromium) ---- LLM API (tool calling)
      |
  S3 (screenshots)
```

### Components
- **API server:** auth/rate limiting, run CRUD, SSE endpoint, approval endpoint.
- **Queue:** BullMQ jobs with retry policy for infrastructure failures only (not agent failures).
- **Worker:** runs the agent loop, owns the Playwright browser, publishes step events to Redis pub/sub.
- **Agent core:** prompt builder, snapshot builder, tool executor, loop detector, safety checker.
- **Storage:** Postgres for structured data, S3 for screenshots.

## 11. Data Model

**runs**
| Column | Type |
|---|---|
| id | uuid (pk) |
| user_id | text |
| task | text |
| start_url | text, nullable |
| status | enum: queued, running, awaiting_approval, succeeded, failed, cancelled, timed_out |
| result | jsonb, nullable |
| failure_reason | text, nullable |
| config | jsonb (max_steps, allowed_domains, budgets) |
| tokens_in / tokens_out | int |
| created_at / started_at / finished_at | timestamptz |

**steps**
| Column | Type |
|---|---|
| id | uuid (pk) |
| run_id | uuid (fk) |
| index | int |
| thought | text |
| action | jsonb (tool + arguments) |
| result | jsonb (success, output, error) |
| screenshot_url | text, nullable |
| duration_ms | int |
| tokens_in / tokens_out | int |
| created_at | timestamptz |

**approvals**
| Column | Type |
|---|---|
| id | uuid (pk) |
| run_id | uuid (fk) |
| step_id | uuid (fk) |
| prompt | text |
| decision | enum: pending, approved, rejected, expired |
| decided_at | timestamptz, nullable |

## 12. API Specification

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/runs` | Create a run `{ task, startUrl?, config? }` |
| GET | `/api/runs` | List the user's runs |
| GET | `/api/runs/:id` | Run details with steps |
| GET | `/api/runs/:id/events` | SSE stream of step events |
| POST | `/api/runs/:id/cancel` | Cancel a run |
| POST | `/api/runs/:id/approvals/:approvalId` | `{ decision: "approved" \| "rejected" }` |
| GET | `/health` | Liveness and readiness |

**SSE event types:** `run.started`, `step.thought`, `step.action`, `step.result`, `step.screenshot`, `approval.requested`, `run.finished`.

## 13. Evaluation and Success Metrics

Build a benchmark suite of 15 to 20 tasks across difficulty levels:

- **Easy:** search a site and report the first result title.
- **Medium:** fill and submit a multi-field form on a test site (with approval).
- **Hard:** compare prices across three sites and return structured JSON.

| Metric | Target |
|---|---|
| Task success rate (benchmark) | 70% or higher |
| Median steps per successful run | 12 or fewer |
| Median run time | under 90 seconds |
| Median cost per run | under a defined token budget |
| Loops / runaway runs | 0 (all stopped by limits) |

Track results per release to show improvement over time in the README.

## 14. Milestones

| Phase | Scope | Duration |
|---|---|---|
| 1. Core loop | CLI agent, snapshot builder, tools, step limit | Week 1 |
| 2. Reliability | Error feedback, retries, loop detection, timeouts, domain controls | Week 2 |
| 3. Service | Express API, BullMQ worker, Postgres, S3, SSE streaming | Week 3 |
| 4. UI and deploy | Next.js UI, approvals flow, Docker, CI/CD, benchmark and README | Week 4 |

## 15. Deployment Plan

- **Frontend:** Vercel.
- **API and worker:** containerized; worker based on the official Playwright image. Deploy to AWS ECS Fargate (worker with at least 2 GB memory) or a single small VM for the first release.
- **Data:** managed Postgres (RDS or Neon), managed Redis (ElastiCache or Upstash), S3 for screenshots.
- **CI/CD:** GitHub Actions to lint, test (Jest), build images, push to registry, and deploy.
- **Monitoring:** structured JSON logs to CloudWatch, alert on failure rate and queue depth.

## 16. Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Sites block automated traffic | Tasks fail | Use friendly demo sites for the benchmark; surface clear failure reasons |
| Prompt injection from page content | Unsafe actions | Untrusted-content framing, approval gates, domain controls |
| Runaway cost | Budget overrun | Token and step budgets, per-user caps, kill switch |
| Chromium memory usage | Worker crashes | Concurrency limits, memory caps, context cleanup |
| Flaky selectors or dynamic pages | Low success rate | ID-based snapshots, wait conditions, error feedback to the model |
| SSRF into internal infrastructure | Security breach | IP range blocking, DNS re-validation, isolated network |

## 17. Open Questions

- Which LLM provider and model to use for the agent loop (cost versus accuracy tradeoff)?
- Authentication approach for the public demo (anonymous with strict limits, or GitHub login)?
- Should screenshots be attached to every step or only on request, to reduce cost?
- Is a vision mode (screenshot-based reasoning) in scope for v1 or a later release?

## 18. Future Scope

- Saved and scheduled tasks.
- Authenticated sessions via a secure credential vault.
- Multi-tab and parallel sub-agents.
- Run replay as a shareable link.
- Self-improvement from failed runs (reflection step).
