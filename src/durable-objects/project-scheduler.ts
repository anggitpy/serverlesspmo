import { DurableObject } from "cloudflare:workers";
import { Hono } from "hono";
import {
  calculateCpmSchedule,
  CycleDetectedError,
  isDependencyType,
  isTaskStatus,
  ScheduleValidationError,
  VALID_DEPENDENCY_TYPES,
  VALID_TASK_STATUSES,
  type CpmDependencyInput,
  type CpmTaskInput,
  type DependencyType,
  type TaskStatus,
} from "../scheduler/cpm";
import { isValidIsoDate, todayUtcIsoDate } from "../utils/date";

export interface TaskRecord {
  id: string;
  wbs_code: string;
  title: string;
  duration_days: number;
  constraint_date: string | null;
  earliest_start: string;
  earliest_finish: string;
  latest_start: string;
  latest_finish: string;
  total_float: number;
  is_critical: boolean;
  status: TaskStatus;
  percent_complete: number;
}

export interface DependencyRecord {
  id: string;
  predecessor_id: string;
  successor_id: string;
  type: DependencyType;
  lag_days: number;
}

export interface CriticalPathSummary {
  task_ids: string[];
  task_count: number;
  total_duration_days: number;
}

export interface ScheduleSnapshot {
  project_start_date: string;
  project_finish_date: string;
  project_duration_days: number;
  tasks: TaskRecord[];
  dependencies: DependencyRecord[];
  critical_path: CriticalPathSummary;
}

export interface CreateTaskInput {
  id?: string;
  wbs_code: string;
  title: string;
  duration_days: number;
  constraint_date?: string | null;
  status?: TaskStatus;
  percent_complete?: number;
}

export interface UpdateTaskInput {
  wbs_code?: string;
  title?: string;
  duration_days?: number;
  constraint_date?: string | null;
  status?: TaskStatus;
  percent_complete?: number;
}

export interface CreateDependencyInput {
  id?: string;
  predecessor_id: string;
  successor_id: string;
  type?: DependencyType;
  lag_days?: number;
}

export interface ReplaceScheduleInput {
  project_start_date: string;
  tasks: CreateTaskInput[];
  dependencies: CreateDependencyInput[];
}

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotFoundError";
  }
}

export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConflictError";
  }
}

interface SqlTaskRow extends Record<string, SqlStorageValue> {
  id: string;
  wbs_code: string;
  title: string;
  duration_days: number;
  constraint_date: string | null;
  earliest_start: string;
  earliest_finish: string;
  latest_start: string;
  latest_finish: string;
  total_float: number;
  is_critical: number;
  status: string;
  percent_complete: number;
}

interface SqlDependencyRow extends Record<string, SqlStorageValue> {
  id: string;
  predecessor_id: string;
  successor_id: string;
  type: string;
  lag_days: number;
}

interface SqlMetaRow extends Record<string, SqlStorageValue> {
  key: string;
  value: string;
}

function rowToTaskRecord(row: SqlTaskRow): TaskRecord {
  return {
    id: row.id,
    wbs_code: row.wbs_code,
    title: row.title,
    duration_days: Number(row.duration_days),
    constraint_date: row.constraint_date ?? null,
    earliest_start: row.earliest_start,
    earliest_finish: row.earliest_finish,
    latest_start: row.latest_start,
    latest_finish: row.latest_finish,
    total_float: Number(row.total_float),
    is_critical: Number(row.is_critical) === 1,
    status: row.status as TaskStatus,
    percent_complete: Number(row.percent_complete),
  };
}

function rowToDependencyRecord(row: SqlDependencyRow): DependencyRecord {
  return {
    id: row.id,
    predecessor_id: row.predecessor_id,
    successor_id: row.successor_id,
    type: row.type as DependencyType,
    lag_days: Number(row.lag_days),
  };
}

export class ProjectSchedulerDO extends DurableObject<Env> {
  private schemaInitialized = false;
  private readonly router: Hono;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.router = this.buildRouter();
  }

  private ensureSchema(): void {
    if (this.schemaInitialized) return;

    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS project_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        wbs_code TEXT NOT NULL,
        title TEXT NOT NULL,
        duration_days INTEGER NOT NULL CHECK (duration_days >= 0),
        constraint_date TEXT,
        earliest_start TEXT NOT NULL DEFAULT '',
        earliest_finish TEXT NOT NULL DEFAULT '',
        latest_start TEXT NOT NULL DEFAULT '',
        latest_finish TEXT NOT NULL DEFAULT '',
        total_float INTEGER NOT NULL DEFAULT 0,
        is_critical INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'not_started'
          CHECK (status IN ('not_started', 'in_progress', 'completed', 'blocked')),
        percent_complete INTEGER NOT NULL DEFAULT 0
          CHECK (percent_complete >= 0 AND percent_complete <= 100)
      );

      CREATE TABLE IF NOT EXISTS dependencies (
        id TEXT PRIMARY KEY,
        predecessor_id TEXT NOT NULL,
        successor_id TEXT NOT NULL,
        type TEXT NOT NULL CHECK (type IN ('FS', 'SS', 'FF', 'SF')),
        lag_days INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY (predecessor_id) REFERENCES tasks(id) ON DELETE CASCADE,
        FOREIGN KEY (successor_id) REFERENCES tasks(id) ON DELETE CASCADE,
        UNIQUE (predecessor_id, successor_id, type)
      );

      CREATE INDEX IF NOT EXISTS idx_dependencies_pred ON dependencies(predecessor_id);
      CREATE INDEX IF NOT EXISTS idx_dependencies_succ ON dependencies(successor_id);
    `);

    this.schemaInitialized = true;
  }

  private getOrInitProjectStartDate(fallbackStartDate?: string): string {
    const existing = this.ctx.storage.sql
      .exec<SqlMetaRow>(
        "SELECT key, value FROM project_meta WHERE key = 'start_date'"
      )
      .toArray();

    if (existing.length > 0 && isValidIsoDate(existing[0].value)) {
      return existing[0].value;
    }

    const startDate =
      fallbackStartDate && isValidIsoDate(fallbackStartDate)
        ? fallbackStartDate
        : todayUtcIsoDate();

    this.ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO project_meta (key, value) VALUES ('start_date', ?)",
      startDate
    );

    return startDate;
  }

  private readAllTasks(): TaskRecord[] {
    const rows = this.ctx.storage.sql
      .exec<SqlTaskRow>(
        `SELECT id, wbs_code, title, duration_days, constraint_date,
                earliest_start, earliest_finish, latest_start, latest_finish,
                total_float, is_critical, status, percent_complete
         FROM tasks
         ORDER BY wbs_code ASC, id ASC`
      )
      .toArray();
    return rows.map(rowToTaskRecord);
  }

  private readAllDependencies(): DependencyRecord[] {
    const rows = this.ctx.storage.sql
      .exec<SqlDependencyRow>(
        `SELECT id, predecessor_id, successor_id, type, lag_days
         FROM dependencies
         ORDER BY id ASC`
      )
      .toArray();
    return rows.map(rowToDependencyRecord);
  }

  /**
   * Recomputes CPM across all tasks and dependencies and persists the updated dates/float/criticality.
   * Must be called inside a transactionSync whenever mutating tasks or dependencies.
   */
  private recalculateAndPersist(startDateOverride?: string): ScheduleSnapshot {
    const projectStartDate = this.getOrInitProjectStartDate(startDateOverride);
    const tasks = this.readAllTasks();
    const dependencies = this.readAllDependencies();

    const taskInputs: CpmTaskInput[] = tasks.map((t) => ({
      id: t.id,
      wbs_code: t.wbs_code,
      title: t.title,
      duration_days: t.duration_days,
      constraint_date: t.constraint_date,
    }));

    const depInputs: CpmDependencyInput[] = dependencies.map((d) => ({
      id: d.id,
      predecessor_id: d.predecessor_id,
      successor_id: d.successor_id,
      type: d.type,
      lag_days: d.lag_days,
    }));

    const cpm = calculateCpmSchedule(projectStartDate, taskInputs, depInputs);

    for (const scheduled of cpm.tasks.values()) {
      this.ctx.storage.sql.exec(
        `UPDATE tasks
         SET earliest_start = ?,
             earliest_finish = ?,
             latest_start = ?,
             latest_finish = ?,
             total_float = ?,
             is_critical = ?
         WHERE id = ?`,
        scheduled.earliest_start,
        scheduled.earliest_finish,
        scheduled.latest_start,
        scheduled.latest_finish,
        scheduled.total_float,
        scheduled.is_critical ? 1 : 0,
        scheduled.id
      );
    }

    const updatedTasks = this.readAllTasks();

    return {
      project_start_date: cpm.project_start_date,
      project_finish_date: cpm.project_finish_date,
      project_duration_days: cpm.project_duration_days,
      tasks: updatedTasks,
      dependencies,
      critical_path: {
        task_ids: cpm.critical_path_task_ids,
        task_count: cpm.critical_path_task_ids.length,
        total_duration_days: cpm.project_duration_days,
      },
    };
  }

  private validateTaskFields(input: {
    wbs_code: unknown;
    title: unknown;
    duration_days: unknown;
    constraint_date?: unknown;
    status?: unknown;
    percent_complete?: unknown;
  }): {
    wbs_code: string;
    title: string;
    duration_days: number;
    constraint_date: string | null;
    status: TaskStatus;
    percent_complete: number;
  } {
    const wbsCode =
      typeof input.wbs_code === "string" ? input.wbs_code.trim() : "";
    if (!wbsCode) {
      throw new ScheduleValidationError("Field 'wbs_code' is required");
    }

    const title = typeof input.title === "string" ? input.title.trim() : "";
    if (!title) {
      throw new ScheduleValidationError("Field 'title' is required");
    }

    if (
      typeof input.duration_days !== "number" ||
      !Number.isInteger(input.duration_days) ||
      input.duration_days < 0
    ) {
      throw new ScheduleValidationError(
        "Field 'duration_days' must be a non-negative integer"
      );
    }

    let constraintDate: string | null = null;
    if (input.constraint_date !== undefined && input.constraint_date !== null && input.constraint_date !== "") {
      if (
        typeof input.constraint_date !== "string" ||
        !isValidIsoDate(input.constraint_date)
      ) {
        throw new ScheduleValidationError(
          "Field 'constraint_date' must be null or a valid UTC ISO date (YYYY-MM-DD)"
        );
      }
      constraintDate = input.constraint_date;
    }

    const statusInput = input.status ?? "not_started";
    if (!isTaskStatus(statusInput)) {
      throw new ScheduleValidationError(
        `Field 'status' must be one of: ${VALID_TASK_STATUSES.join(", ")}`
      );
    }

    const percentComplete = input.percent_complete ?? 0;
    if (
      typeof percentComplete !== "number" ||
      !Number.isInteger(percentComplete) ||
      percentComplete < 0 ||
      percentComplete > 100
    ) {
      throw new ScheduleValidationError(
        "Field 'percent_complete' must be an integer between 0 and 100"
      );
    }

    return {
      wbs_code: wbsCode,
      title,
      duration_days: input.duration_days,
      constraint_date: constraintDate,
      status: statusInput,
      percent_complete: percentComplete,
    };
  }

  getSchedule(defaultStartDate?: string): ScheduleSnapshot {
    this.ensureSchema();
    return this.ctx.storage.transactionSync(() =>
      this.recalculateAndPersist(defaultStartDate)
    );
  }

  setProjectStartDate(startDate: string): ScheduleSnapshot {
    this.ensureSchema();
    if (!isValidIsoDate(startDate)) {
      throw new ScheduleValidationError(
        "Field 'start_date' must be a valid UTC ISO date (YYYY-MM-DD)"
      );
    }
    return this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec(
        "INSERT OR REPLACE INTO project_meta (key, value) VALUES ('start_date', ?)",
        startDate
      );
      return this.recalculateAndPersist(startDate);
    });
  }

  createTask(
    input: CreateTaskInput,
    defaultStartDate?: string
  ): { task: TaskRecord; schedule: ScheduleSnapshot } {
    this.ensureSchema();
    const validated = this.validateTaskFields(input);
    const id =
      typeof input.id === "string" && input.id.trim()
        ? input.id.trim()
        : crypto.randomUUID();

    return this.ctx.storage.transactionSync(() => {
      const existing = this.ctx.storage.sql
        .exec<{ id: string }>("SELECT id FROM tasks WHERE id = ?", id)
        .toArray();
      if (existing.length > 0) {
        throw new ConflictError(`Task with id '${id}' already exists`);
      }

      this.ctx.storage.sql.exec(
        `INSERT INTO tasks (
          id, wbs_code, title, duration_days, constraint_date,
          status, percent_complete
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        id,
        validated.wbs_code,
        validated.title,
        validated.duration_days,
        validated.constraint_date,
        validated.status,
        validated.percent_complete
      );

      const schedule = this.recalculateAndPersist(defaultStartDate);
      const task = schedule.tasks.find((t) => t.id === id)!;
      return { task, schedule };
    });
  }

  updateTask(
    taskId: string,
    input: UpdateTaskInput
  ): { task: TaskRecord; schedule: ScheduleSnapshot } {
    this.ensureSchema();

    return this.ctx.storage.transactionSync(() => {
      const rows = this.ctx.storage.sql
        .exec<SqlTaskRow>(
          `SELECT id, wbs_code, title, duration_days, constraint_date,
                  earliest_start, earliest_finish, latest_start, latest_finish,
                  total_float, is_critical, status, percent_complete
           FROM tasks WHERE id = ?`,
          taskId
        )
        .toArray();

      if (rows.length === 0) {
        throw new NotFoundError(`Task '${taskId}' not found`);
      }

      const current = rowToTaskRecord(rows[0]);
      const validated = this.validateTaskFields({
        wbs_code: input.wbs_code !== undefined ? input.wbs_code : current.wbs_code,
        title: input.title !== undefined ? input.title : current.title,
        duration_days:
          input.duration_days !== undefined
            ? input.duration_days
            : current.duration_days,
        constraint_date:
          input.constraint_date !== undefined
            ? input.constraint_date
            : current.constraint_date,
        status: input.status !== undefined ? input.status : current.status,
        percent_complete:
          input.percent_complete !== undefined
            ? input.percent_complete
            : current.percent_complete,
      });

      this.ctx.storage.sql.exec(
        `UPDATE tasks
         SET wbs_code = ?,
             title = ?,
             duration_days = ?,
             constraint_date = ?,
             status = ?,
             percent_complete = ?
         WHERE id = ?`,
        validated.wbs_code,
        validated.title,
        validated.duration_days,
        validated.constraint_date,
        validated.status,
        validated.percent_complete,
        taskId
      );

      const schedule = this.recalculateAndPersist();
      const task = schedule.tasks.find((t) => t.id === taskId)!;
      return { task, schedule };
    });
  }

  deleteTask(taskId: string): {
    deleted_task_id: string;
    schedule: ScheduleSnapshot;
  } {
    this.ensureSchema();

    return this.ctx.storage.transactionSync(() => {
      const rows = this.ctx.storage.sql
        .exec<{ id: string }>("SELECT id FROM tasks WHERE id = ?", taskId)
        .toArray();

      if (rows.length === 0) {
        throw new NotFoundError(`Task '${taskId}' not found`);
      }

      this.ctx.storage.sql.exec(
        "DELETE FROM dependencies WHERE predecessor_id = ? OR successor_id = ?",
        taskId,
        taskId
      );
      this.ctx.storage.sql.exec("DELETE FROM tasks WHERE id = ?", taskId);

      const schedule = this.recalculateAndPersist();
      return { deleted_task_id: taskId, schedule };
    });
  }

  addDependency(
    input: CreateDependencyInput
  ): { dependency: DependencyRecord; schedule: ScheduleSnapshot } {
    this.ensureSchema();

    const predecessorId =
      typeof input.predecessor_id === "string"
        ? input.predecessor_id.trim()
        : "";
    const successorId =
      typeof input.successor_id === "string" ? input.successor_id.trim() : "";

    if (!predecessorId || !successorId) {
      throw new ScheduleValidationError(
        "Fields 'predecessor_id' and 'successor_id' are required"
      );
    }

    const typeInput = input.type ?? "FS";
    if (!isDependencyType(typeInput)) {
      throw new ScheduleValidationError(
        `Field 'type' must be one of: ${VALID_DEPENDENCY_TYPES.join(", ")}`
      );
    }

    const lagDays = input.lag_days ?? 0;
    if (typeof lagDays !== "number" || !Number.isInteger(lagDays)) {
      throw new ScheduleValidationError("Field 'lag_days' must be an integer");
    }

    const id =
      typeof input.id === "string" && input.id.trim()
        ? input.id.trim()
        : crypto.randomUUID();

    return this.ctx.storage.transactionSync(() => {
      const predExists = this.ctx.storage.sql
        .exec<{ id: string }>("SELECT id FROM tasks WHERE id = ?", predecessorId)
        .toArray();
      if (predExists.length === 0) {
        throw new NotFoundError(`Predecessor task '${predecessorId}' not found`);
      }

      const succExists = this.ctx.storage.sql
        .exec<{ id: string }>("SELECT id FROM tasks WHERE id = ?", successorId)
        .toArray();
      if (succExists.length === 0) {
        throw new NotFoundError(`Successor task '${successorId}' not found`);
      }

      const duplicate = this.ctx.storage.sql
        .exec<{ id: string }>(
          `SELECT id FROM dependencies
           WHERE predecessor_id = ? AND successor_id = ? AND type = ?`,
          predecessorId,
          successorId,
          typeInput
        )
        .toArray();
      if (duplicate.length > 0) {
        throw new ConflictError(
          `Dependency (${predecessorId} -> ${successorId}, ${typeInput}) already exists`
        );
      }

      // Insert inside transactionSync; recalculateAndPersist runs cycle detection
      // and rolls back automatically if a cycle is detected.
      this.ctx.storage.sql.exec(
        `INSERT INTO dependencies (id, predecessor_id, successor_id, type, lag_days)
         VALUES (?, ?, ?, ?, ?)`,
        id,
        predecessorId,
        successorId,
        typeInput,
        lagDays
      );

      const schedule = this.recalculateAndPersist();
      const dependency: DependencyRecord = {
        id,
        predecessor_id: predecessorId,
        successor_id: successorId,
        type: typeInput,
        lag_days: lagDays,
      };

      return { dependency, schedule };
    });
  }

  removeDependency(depId: string): {
    deleted_dependency_id: string;
    schedule: ScheduleSnapshot;
  } {
    this.ensureSchema();

    return this.ctx.storage.transactionSync(() => {
      const rows = this.ctx.storage.sql
        .exec<{ id: string }>("SELECT id FROM dependencies WHERE id = ?", depId)
        .toArray();

      if (rows.length === 0) {
        throw new NotFoundError(`Dependency '${depId}' not found`);
      }

      this.ctx.storage.sql.exec("DELETE FROM dependencies WHERE id = ?", depId);
      const schedule = this.recalculateAndPersist();
      return { deleted_dependency_id: depId, schedule };
    });
  }

  replaceSchedule(input: ReplaceScheduleInput): ScheduleSnapshot {
    this.ensureSchema();

    if (!isValidIsoDate(input.project_start_date)) {
      throw new ScheduleValidationError(
        "Field 'project_start_date' must be a valid UTC ISO date (YYYY-MM-DD)"
      );
    }

    return this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec("DELETE FROM dependencies");
      this.ctx.storage.sql.exec("DELETE FROM tasks");
      this.ctx.storage.sql.exec(
        "INSERT OR REPLACE INTO project_meta (key, value) VALUES ('start_date', ?)",
        input.project_start_date
      );

      for (const taskInput of input.tasks) {
        const validated = this.validateTaskFields(taskInput);
        const id =
          typeof taskInput.id === "string" && taskInput.id.trim()
            ? taskInput.id.trim()
            : crypto.randomUUID();
        this.ctx.storage.sql.exec(
          `INSERT INTO tasks (
            id, wbs_code, title, duration_days, constraint_date,
            status, percent_complete
          ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          id,
          validated.wbs_code,
          validated.title,
          validated.duration_days,
          validated.constraint_date,
          validated.status,
          validated.percent_complete
        );
      }

      for (const depInput of input.dependencies) {
        const type = depInput.type ?? "FS";
        if (!isDependencyType(type)) {
          throw new ScheduleValidationError(
            `Dependency type must be one of: ${VALID_DEPENDENCY_TYPES.join(", ")}`
          );
        }
        const lagDays = depInput.lag_days ?? 0;
        if (typeof lagDays !== "number" || !Number.isInteger(lagDays)) {
          throw new ScheduleValidationError("Dependency lag_days must be an integer");
        }
        const id =
          typeof depInput.id === "string" && depInput.id.trim()
            ? depInput.id.trim()
            : crypto.randomUUID();
        this.ctx.storage.sql.exec(
          `INSERT INTO dependencies (id, predecessor_id, successor_id, type, lag_days)
           VALUES (?, ?, ?, ?, ?)`,
          id,
          depInput.predecessor_id,
          depInput.successor_id,
          type,
          lagDays
        );
      }

      return this.recalculateAndPersist(input.project_start_date);
    });
  }

  private buildRouter(): Hono {
    const app = new Hono();

    app.onError((err, c) => {
      if (err instanceof CycleDetectedError) {
        return c.json(
          { error: err.message, code: "CYCLE_DETECTED", cycle: err.cycle },
          400
        );
      }
      if (err instanceof ScheduleValidationError) {
        return c.json({ error: err.message, code: "VALIDATION_ERROR" }, 400);
      }
      if (err instanceof NotFoundError) {
        return c.json({ error: err.message, code: "NOT_FOUND" }, 404);
      }
      if (err instanceof ConflictError) {
        return c.json({ error: err.message, code: "CONFLICT" }, 409);
      }
      return c.json(
        { error: err instanceof Error ? err.message : "Internal schedule error" },
        500
      );
    });

    app.get("/schedule", (c) => {
      const startDate = c.req.query("start_date");
      return c.json(this.getSchedule(startDate));
    });

    app.post("/tasks", async (c) => {
      let body: CreateTaskInput;
      try {
        body = await c.req.json<CreateTaskInput>();
      } catch {
        return c.json({ error: "Invalid JSON payload" }, 400);
      }
      const startDate = c.req.query("start_date");
      const result = this.createTask(body, startDate);
      return c.json(result, 201);
    });

    app.patch("/tasks/:taskId", async (c) => {
      let body: UpdateTaskInput;
      try {
        body = await c.req.json<UpdateTaskInput>();
      } catch {
        return c.json({ error: "Invalid JSON payload" }, 400);
      }
      const result = this.updateTask(c.req.param("taskId"), body);
      return c.json(result);
    });

    app.delete("/tasks/:taskId", (c) => {
      const result = this.deleteTask(c.req.param("taskId"));
      return c.json(result);
    });

    app.post("/dependencies", async (c) => {
      let body: CreateDependencyInput;
      try {
        body = await c.req.json<CreateDependencyInput>();
      } catch {
        return c.json({ error: "Invalid JSON payload" }, 400);
      }
      const result = this.addDependency(body);
      return c.json(result, 201);
    });

    app.delete("/dependencies/:depId", (c) => {
      const result = this.removeDependency(c.req.param("depId"));
      return c.json(result);
    });

    app.post("/seed", async (c) => {
      let body: ReplaceScheduleInput;
      try {
        body = await c.req.json<ReplaceScheduleInput>();
      } catch {
        return c.json({ error: "Invalid JSON payload" }, 400);
      }
      const schedule = this.replaceSchedule(body);
      return c.json(schedule, 201);
    });

    return app;
  }

  override async fetch(request: Request): Promise<Response> {
    return this.router.fetch(request);
  }
}
