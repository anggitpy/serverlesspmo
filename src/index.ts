import { Hono } from "hono";
import { buildConstructionSeedSchedule } from "./seed/construction-schedule";
import { isValidIsoDate, todayUtcIsoDate } from "./utils/date";

export { ProjectSchedulerDO } from "./durable-objects/project-scheduler";

export interface ProjectRow {
  id: string;
  org_id: string;
  name: string;
  location: string;
  start_date: string;
  status: ProjectStatus;
  created_at: string;
}

const VALID_PROJECT_STATUSES = [
  "planning",
  "active",
  "on_hold",
  "completed",
  "archived",
] as const;

type ProjectStatus = (typeof VALID_PROJECT_STATUSES)[number];

const DEFAULT_ORG_ID = "org-default";

function isProjectStatus(value: unknown): value is ProjectStatus {
  return (
    typeof value === "string" &&
    (VALID_PROJECT_STATUSES as readonly string[]).includes(value)
  );
}

function isLocalDevRequest(urlStr: string): boolean {
  try {
    const { hostname } = new URL(urlStr);
    return (
      hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname === "::1" ||
      hostname === "[::1]"
    );
  } catch {
    return false;
  }
}

function getProjectStub(env: Env, projectId: string) {
  const id = env.PROJECT_DO.idFromName(projectId);
  return env.PROJECT_DO.get(id);
}

async function forwardToDO(
  env: Env,
  projectId: string,
  path: string,
  init?: RequestInit
): Promise<Response> {
  const stub = getProjectStub(env, projectId);
  const doUrl = `http://project-scheduler${path}`;
  return stub.fetch(doUrl, init);
}

async function findProject(
  db: D1Database,
  projectId: string
): Promise<ProjectRow | null> {
  return db
    .prepare(
      "SELECT id, org_id, name, location, start_date, status, created_at FROM projects WHERE id = ?"
    )
    .bind(projectId)
    .first<ProjectRow>();
}

const app = new Hono<{ Bindings: Env }>();

app.get("/api/health", (c) => {
  return c.json({
    status: "ok",
    timestamp: new Date().toISOString(),
  });
});

app.get("/api/projects", async (c) => {
  const orgId = c.req.query("org_id");

  const stmt = orgId
    ? c.env.DB.prepare(
        "SELECT id, org_id, name, location, start_date, status, created_at FROM projects WHERE org_id = ? ORDER BY created_at DESC"
      ).bind(orgId)
    : c.env.DB.prepare(
        "SELECT id, org_id, name, location, start_date, status, created_at FROM projects ORDER BY created_at DESC"
      );

  const { results } = await stmt.all<ProjectRow>();
  return c.json({ projects: results });
});

app.post("/api/projects", async (c) => {
  let body: Record<string, unknown>;
  try {
    body = await c.req.json<Record<string, unknown>>();
  } catch {
    return c.json({ error: "Invalid JSON payload" }, 400);
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) {
    return c.json({ error: "Field 'name' is required" }, 400);
  }

  const orgId =
    typeof body.org_id === "string" && body.org_id.trim()
      ? body.org_id.trim()
      : DEFAULT_ORG_ID;

  const location =
    typeof body.location === "string" ? body.location.trim() : "";

  const startDate =
    typeof body.start_date === "string" && body.start_date.trim()
      ? body.start_date.trim()
      : todayUtcIsoDate();

  if (!isValidIsoDate(startDate)) {
    return c.json(
      { error: "Field 'start_date' must be a valid UTC ISO date (YYYY-MM-DD)" },
      400
    );
  }

  const statusInput = body.status ?? "planning";
  if (!isProjectStatus(statusInput)) {
    return c.json(
      {
        error: `Field 'status' must be one of: ${VALID_PROJECT_STATUSES.join(", ")}`,
      },
      400
    );
  }

  const orgExists = await c.env.DB.prepare(
    "SELECT id FROM organizations WHERE id = ?"
  )
    .bind(orgId)
    .first<{ id: string }>();

  if (!orgExists) {
    return c.json({ error: `Organization '${orgId}' not found` }, 400);
  }

  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

  await c.env.DB.prepare(
    "INSERT INTO projects (id, org_id, name, location, start_date, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
  )
    .bind(id, orgId, name, location, startDate, statusInput, createdAt)
    .run();

  const project: ProjectRow = {
    id,
    org_id: orgId,
    name,
    location,
    start_date: startDate,
    status: statusInput,
    created_at: createdAt,
  };

  return c.json(project, 201);
});

// --- Project Schedule & Strict Dependency Routes (Durable Object per Project) ---

app.get("/api/projects/:id/schedule", async (c) => {
  const projectId = c.req.param("id");
  const project = await findProject(c.env.DB, projectId);
  const query = project
    ? `?start_date=${encodeURIComponent(project.start_date)}`
    : "";
  return forwardToDO(c.env, projectId, `/schedule${query}`, { method: "GET" });
});

app.post("/api/projects/:id/tasks", async (c) => {
  const projectId = c.req.param("id");
  const project = await findProject(c.env.DB, projectId);
  const query = project
    ? `?start_date=${encodeURIComponent(project.start_date)}`
    : "";
  const body = await c.req.text();
  return forwardToDO(c.env, projectId, `/tasks${query}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
});

app.patch("/api/projects/:id/tasks/:taskId", async (c) => {
  const projectId = c.req.param("id");
  const taskId = encodeURIComponent(c.req.param("taskId"));
  const body = await c.req.text();
  return forwardToDO(c.env, projectId, `/tasks/${taskId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body,
  });
});

app.delete("/api/projects/:id/tasks/:taskId", async (c) => {
  const projectId = c.req.param("id");
  const taskId = encodeURIComponent(c.req.param("taskId"));
  return forwardToDO(c.env, projectId, `/tasks/${taskId}`, {
    method: "DELETE",
  });
});

app.post("/api/projects/:id/dependencies", async (c) => {
  const projectId = c.req.param("id");
  const body = await c.req.text();
  return forwardToDO(c.env, projectId, "/dependencies", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
});

app.delete("/api/projects/:id/dependencies/:depId", async (c) => {
  const projectId = c.req.param("id");
  const depId = encodeURIComponent(c.req.param("depId"));
  return forwardToDO(c.env, projectId, `/dependencies/${depId}`, {
    method: "DELETE",
  });
});

// --- Dev-Only Construction Schedule Seeding Route ---

app.post("/api/dev/seed/:projectId", async (c) => {
  if (!isLocalDevRequest(c.req.url)) {
    return c.json(
      { error: "Dev seeding endpoint is only available on localhost" },
      403
    );
  }

  const projectId = c.req.param("projectId");
  let requestedStartDate: string | undefined;
  let requestedName: string | undefined;

  const rawBody = await c.req.text();
  if (rawBody.trim()) {
    try {
      const parsed = JSON.parse(rawBody) as Record<string, unknown>;
      if (typeof parsed.start_date === "string" && parsed.start_date.trim()) {
        if (!isValidIsoDate(parsed.start_date.trim())) {
          return c.json(
            {
              error:
                "Field 'start_date' must be a valid UTC ISO date (YYYY-MM-DD)",
            },
            400
          );
        }
        requestedStartDate = parsed.start_date.trim();
      }
      if (typeof parsed.name === "string" && parsed.name.trim()) {
        requestedName = parsed.name.trim();
      }
    } catch {
      return c.json({ error: "Invalid JSON payload" }, 400);
    }
  }

  let project = await findProject(c.env.DB, projectId);
  const startDate = requestedStartDate ?? project?.start_date ?? todayUtcIsoDate();

  if (!project) {
    await c.env.DB.prepare(
      "INSERT OR IGNORE INTO organizations (id, name, slug) VALUES (?, ?, ?)"
    )
      .bind(DEFAULT_ORG_ID, "Apex Construction Group", "apex-construction")
      .run();

    const createdAt = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
    const name = requestedName ?? `Construction Project (${projectId})`;

    await c.env.DB.prepare(
      "INSERT OR IGNORE INTO projects (id, org_id, name, location, start_date, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
    )
      .bind(
        projectId,
        DEFAULT_ORG_ID,
        name,
        "Local Dev Site",
        startDate,
        "active",
        createdAt
      )
      .run();

    project = await findProject(c.env.DB, projectId);
  }

  const seedPayload = buildConstructionSeedSchedule(startDate);
  const doResp = await forwardToDO(c.env, projectId, "/seed", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(seedPayload),
  });

  if (!doResp.ok) {
    return doResp;
  }

  const schedule = await doResp.json();
  return c.json(
    {
      project,
      schedule,
    },
    201
  );
});

export default app;
