# PMOCW — Serverless Construction CPM Scheduler

A full-stack **Construction Project Management & Critical Path Method (CPM) Scheduling** tool built natively on the Cloudflare Developer Platform.

Each construction project runs inside its own **SQLite-backed Cloudflare Durable Object** (`ProjectSchedulerDO`), guaranteeing serialized, race-condition-free schedule mutations with strict dependency enforcement, cycle detection, and instant CPM recalculation.

---

## Features

- **Strict Dependency Engine (`FS`, `SS`, `FF`, `SF`)**
  - Supports **Finish-to-Start (FS)**, **Start-to-Start (SS)**, **Finish-to-Finish (FF)**, and **Start-to-Finish (SF)** links.
  - Supports positive **lag** days, negative **lead** days, and **Start No Earlier Than (SNET)** task constraint dates.
- **Cycle Detection & Atomic Rollback**
  - Uses Kahn's algorithm + DFS path reconstruction to reject circular dependencies (e.g., `A -> B -> C -> A` and self-links `A -> A`) with exact human-readable cycle paths.
  - All mutations execute inside Durable Object SQLite `transactionSync` blocks so invalid links roll back cleanly.
- **Full Critical Path Method (CPM) Calculation**
  - Forward Pass (`earliest_start`, `earliest_finish`) and Backward Pass (`latest_start`, `latest_finish`, `total_float`, `is_critical`).
  - All dates are stored and computed as **UTC ISO date strings (`YYYY-MM-DD`)** using integer UTC day arithmetic to prevent timezone or DST drift on `workerd`.
- **Interactive React Schedule & SVG Gantt UI**
  - Project selector, project creation, and one-click 10-task construction demo seeding.
  - SVG Gantt timeline highlighting **Critical Path** tasks in red and non-critical tasks in blue with visual Total Float (slack) extensions and dependency connectors.
  - Inline duration editing in the schedule table that immediately recalculates downstream dates and updates the Gantt bars.

---

## Tech Stack & Architecture

| Layer | Technology | Role |
| :--- | :--- | :--- |
| **Runtime** | Cloudflare Workers (`workerd`) | Edge API runtime and local offline simulation via Miniflare |
| **Backend API** | Hono + TypeScript | REST API routing to D1 and per-project Durable Objects |
| **Schedule State** | Durable Objects + SQLite (`new_sqlite_classes`) | One `ProjectSchedulerDO` instance per project for atomic CPM scheduling |
| **App Metadata** | Cloudflare D1 (`pm-metadata`) | Multi-tenant `organizations`, `users`, and `projects` directory |
| **File Storage** | Cloudflare R2 (`pm-blueprints`) | Storage bucket for blueprints, site photos, and permits |
| **Frontend** | React 19 + Vite + `@cloudflare/vite-plugin` | Clean SPA schedule table and SVG Gantt chart |
| **Testing** | Vitest + `@cloudflare/vitest-plugin` | Unit and integration tests running inside the Workers runtime |

---

## Project Structure

```text
.
├── cloudflare.config.ts               # Cloudflare Vite plugin v2 config (DO, D1, R2, SPA assets)
├── wrangler.jsonc                     # Wrangler CLI config (D1, R2, DO SQLite migrations)
├── schema.sql                         # D1 multi-tenant schema (organizations, users, projects)
├── index.html                         # SPA HTML entry point
├── vite.config.ts                     # Vite + React + @cloudflare/vite-plugin (shared .wrangler/state)
├── vitest.config.ts                   # Vitest + @cloudflare/vitest-plugin config
├── src/
│   ├── index.ts                       # Hono API entry point & ProjectSchedulerDO export
│   ├── durable-objects/
│   │   └── project-scheduler.ts       # ProjectSchedulerDO (SQLite tables, atomic CRUD, CPM sync)
│   ├── scheduler/
│   │   └── cpm.ts                     # Pure CPM engine (cycle detection, forward & backward pass)
│   ├── seed/
│   │   └── construction-schedule.ts   # Realistic 10-task construction schedule seed data
│   ├── utils/
│   │   └── date.ts                    # Pure UTC ISO (YYYY-MM-DD) date validation & day math
│   └── client/                        # React SPA (App, GanttChart, ScheduleTable, API client)
└── test/
    ├── cpm.test.ts                    # CPM math & ProjectSchedulerDO SQLite integration tests
    └── seed.test.ts                   # 10-task construction seed validation test
```

---

## Running Locally (100% Offline)

No Docker or external database is required—D1, R2, and SQLite Durable Objects all run locally via Miniflare and persist under `.wrangler/state`.

### Prerequisites
- **Node.js 20+** and **npm**

### 1. Clone and install dependencies
```bash
git clone git@github.com:anggitpy/serverlesspmo.git
cd serverlesspmo
npm install
```

### 2. Create local secrets file (`.dev.vars`)
Create a `.dev.vars` file in the project root (already ignored by `.gitignore`):
```dotenv
JWT_SECRET="local-dev-jwt-secret-change-me"
```

### 3. Initialize the local D1 database
```bash
npm run db:init:local
```
This runs `schema.sql` against the local `pm-metadata` D1 database and seeds a default local organization (`org-default`).

### 4. Start the local dev server
```bash
npm run dev
```
Open **http://localhost:5173** in your browser.
- Vite serves the React frontend with HMR and routes `/api/*` directly into the Cloudflare Worker running inside `workerd`, sharing state with Wrangler via `.wrangler/state`.
- Click **Seed 10-Task Demo** (or **+ New Project**) in the top bar to populate a realistic 10-task construction schedule.

> **API-only mode:** If you only want to run the Worker API via Wrangler without Vite, run `npm run dev:worker` (serves on `http://127.0.0.1:8787`).

### 5. Useful development commands
```bash
npm test              # Run Vitest unit & Durable Object integration tests inside workerd
npm run typecheck     # Run TypeScript compiler check (tsc --noEmit)
npm run types         # Regenerate worker-configuration.d.ts from wrangler.jsonc
npm run build         # Build both the Worker bundle and React client SPA
```

---

## API Reference

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Health check (`200 OK`) |
| `GET` | `/api/projects` | List projects from D1 (optional `?org_id=...`) |
| `POST` | `/api/projects` | Create a project in D1 (`name`, `location`, `start_date`, `status`) |
| `GET` | `/api/projects/:id/schedule` | Get full schedule (tasks, dependencies, critical path summary) from DO |
| `POST` | `/api/projects/:id/tasks` | Create a task and recalculate CPM |
| `PATCH` | `/api/projects/:id/tasks/:taskId` | Update task fields (e.g. `duration_days`, `status`) and recalculate CPM |
| `DELETE` | `/api/projects/:id/tasks/:taskId` | Delete a task (and its links) and recalculate CPM |
| `POST` | `/api/projects/:id/dependencies` | Add dependency (`FS`/`SS`/`FF`/`SF` + `lag_days`); rejects cycles with `400` |
| `DELETE` | `/api/projects/:id/dependencies/:depId` | Remove a dependency and recalculate CPM |
| `POST` | `/api/dev/seed/:projectId` | **Localhost only** — seeds a 10-task construction schedule into the project DO |

---

## Deploying to Cloudflare

### Prerequisites
- A Cloudflare account with **Workers**, **D1**, **R2**, and **Durable Objects** enabled.
- Wrangler authenticated locally:
  ```bash
  npx wrangler login
  ```

### 1. Create the remote D1 database
```bash
npx wrangler d1 create pm-metadata
```
Copy the `database_id` returned by Cloudflare and replace `"local-dev-id"` in both:
- `wrangler.jsonc` (`d1_databases[0].database_id`)
- `cloudflare.config.ts` (`worker.env.DB.id`)

### 2. Initialize the remote D1 schema
```bash
npx wrangler d1 execute pm-metadata --remote --file=./schema.sql
```

### 3. Create the remote R2 bucket
```bash
npx wrangler r2 bucket create pm-blueprints
```

### 4. Set production secrets
```bash
npx wrangler secret put JWT_SECRET
```
Enter a strong random secret when prompted.

### 5. Build and deploy
Build the Worker bundle and React SPA assets, then deploy to Cloudflare:
```bash
npm run build
npx wrangler deploy --assets=.cloudflare/output/v1/workers/default/assets
```
On first deploy, Wrangler applies the `v1` migration (`new_sqlite_classes: ["ProjectSchedulerDO"]`), binds your remote D1 database and R2 bucket, and uploads the compiled SPA assets alongside the Hono Worker.

> **Note:** `POST /api/dev/seed/:projectId` automatically returns `403 Forbidden` on non-localhost hostnames in production.
