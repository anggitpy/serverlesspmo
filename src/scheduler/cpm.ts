import {
  addDaysUtc,
  diffDaysUtc,
  isValidIsoDate,
} from "../utils/date";

export type DependencyType = "FS" | "SS" | "FF" | "SF";

export const VALID_DEPENDENCY_TYPES: readonly DependencyType[] = [
  "FS",
  "SS",
  "FF",
  "SF",
] as const;

export function isDependencyType(value: unknown): value is DependencyType {
  return (
    typeof value === "string" &&
    (VALID_DEPENDENCY_TYPES as readonly string[]).includes(value)
  );
}

export type TaskStatus =
  | "not_started"
  | "in_progress"
  | "completed"
  | "blocked";

export const VALID_TASK_STATUSES: readonly TaskStatus[] = [
  "not_started",
  "in_progress",
  "completed",
  "blocked",
] as const;

export function isTaskStatus(value: unknown): value is TaskStatus {
  return (
    typeof value === "string" &&
    (VALID_TASK_STATUSES as readonly string[]).includes(value)
  );
}

export interface CpmTaskInput {
  id: string;
  wbs_code?: string;
  title?: string;
  duration_days: number;
  constraint_date?: string | null;
}

export interface CpmDependencyInput {
  id: string;
  predecessor_id: string;
  successor_id: string;
  type: DependencyType;
  lag_days: number;
}

export interface CpmScheduledTask {
  id: string;
  duration_days: number;
  constraint_date: string | null;
  earliest_start_day: number;
  earliest_finish_day: number;
  latest_start_day: number;
  latest_finish_day: number;
  earliest_start: string;
  earliest_finish: string;
  latest_start: string;
  latest_finish: string;
  total_float: number;
  is_critical: boolean;
}

export interface CpmResult {
  project_start_date: string;
  project_finish_date: string;
  project_duration_days: number;
  tasks: Map<string, CpmScheduledTask>;
  topological_order: string[];
  critical_path_task_ids: string[];
}

export class CycleDetectedError extends Error {
  readonly cycle: string[];

  constructor(cycle: string[], message?: string) {
    super(
      message ??
        `Circular dependency detected: ${cycle.join(" -> ")}`
    );
    this.name = "CycleDetectedError";
    this.cycle = cycle;
  }
}

export class ScheduleValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScheduleValidationError";
  }
}

/**
 * Validates that the task/dependency graph is a DAG and returns a topological ordering.
 * Throws CycleDetectedError with the exact cycle path if any cycle exists.
 */
export function detectCyclesAndSort(
  tasks: readonly CpmTaskInput[],
  dependencies: readonly CpmDependencyInput[]
): string[] {
  const taskMap = new Map<string, CpmTaskInput>();
  for (const task of tasks) {
    if (taskMap.has(task.id)) {
      throw new ScheduleValidationError(`Duplicate task ID: '${task.id}'`);
    }
    taskMap.set(task.id, task);
  }

  const adj = new Map<string, string[]>();
  const inDegree = new Map<string, number>();

  for (const task of tasks) {
    adj.set(task.id, []);
    inDegree.set(task.id, 0);
  }

  for (const dep of dependencies) {
    if (!taskMap.has(dep.predecessor_id)) {
      throw new ScheduleValidationError(
        `Dependency '${dep.id}' references unknown predecessor '${dep.predecessor_id}'`
      );
    }
    if (!taskMap.has(dep.successor_id)) {
      throw new ScheduleValidationError(
        `Dependency '${dep.id}' references unknown successor '${dep.successor_id}'`
      );
    }
    if (!isDependencyType(dep.type)) {
      throw new ScheduleValidationError(
        `Dependency '${dep.id}' has invalid type '${String(dep.type)}'`
      );
    }
    if (dep.predecessor_id === dep.successor_id) {
      const label = formatTaskLabel(taskMap.get(dep.predecessor_id)!);
      throw new CycleDetectedError(
        [dep.predecessor_id, dep.successor_id],
        `Circular dependency detected: task ${label} cannot depend on itself`
      );
    }

    adj.get(dep.predecessor_id)!.push(dep.successor_id);
    inDegree.set(dep.successor_id, (inDegree.get(dep.successor_id) ?? 0) + 1);
  }

  // Kahn's algorithm for deterministic topological sort
  const queue: string[] = [];
  for (const task of tasks) {
    if ((inDegree.get(task.id) ?? 0) === 0) {
      queue.push(task.id);
    }
  }

  const topoOrder: string[] = [];
  let head = 0;
  while (head < queue.length) {
    const current = queue[head++];
    topoOrder.push(current);

    for (const next of adj.get(current) ?? []) {
      const nextDeg = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) {
        queue.push(next);
      }
    }
  }

  if (topoOrder.length < tasks.length) {
    const cycle = findCyclePath(tasks, adj, taskMap);
    throw new CycleDetectedError(cycle.ids, `Circular dependency detected: ${cycle.labels.join(" -> ")}`);
  }

  return topoOrder;
}

function formatTaskLabel(task: CpmTaskInput): string {
  if (task.wbs_code && task.title) {
    return `${task.wbs_code} (${task.title})`;
  }
  if (task.title) {
    return `${task.title} [${task.id}]`;
  }
  return task.id;
}

function findCyclePath(
  tasks: readonly CpmTaskInput[],
  adj: Map<string, string[]>,
  taskMap: Map<string, CpmTaskInput>
): { ids: string[]; labels: string[] } {
  // 0 = unvisited, 1 = visiting (on current recursion stack), 2 = visited
  const state = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  const stackIndex = new Map<string, number>();

  for (const task of tasks) {
    state.set(task.id, 0);
  }

  const dfs = (nodeId: string): string[] | null => {
    state.set(nodeId, 1);
    stackIndex.set(nodeId, stack.length);
    stack.push(nodeId);

    for (const nextId of adj.get(nodeId) ?? []) {
      const nextState = state.get(nextId) ?? 0;
      if (nextState === 1) {
        const startIdx = stackIndex.get(nextId)!;
        return [...stack.slice(startIdx), nextId];
      }
      if (nextState === 0) {
        const found = dfs(nextId);
        if (found) return found;
      }
    }

    stack.pop();
    stackIndex.delete(nodeId);
    state.set(nodeId, 2);
    return null;
  };

  for (const task of tasks) {
    if (state.get(task.id) === 0) {
      const cycleIds = dfs(task.id);
      if (cycleIds) {
        return {
          ids: cycleIds,
          labels: cycleIds.map((id) => formatTaskLabel(taskMap.get(id)!)),
        };
      }
    }
  }

  return { ids: [], labels: [] };
}

/**
 * Computes the equivalent start-to-start edge weight w(p, s) such that:
 * - Forward pass:  ES[s] >= ES[p] + w(p, s)
 * - Backward pass: LS[p] <= LS[s] - w(p, s)
 *
 * Derivation (with EF = ES + duration and LF = LS + duration):
 * - FS: ES[s] >= EF[p] + lag         => ES[s] >= ES[p] + d[p] + lag
 * - SS: ES[s] >= ES[p] + lag         => ES[s] >= ES[p] + lag
 * - FF: EF[s] >= EF[p] + lag         => ES[s] >= ES[p] + d[p] - d[s] + lag
 * - SF: EF[s] >= ES[p] + lag         => ES[s] >= ES[p] - d[s] + lag
 */
function edgeWeight(
  type: DependencyType,
  predDuration: number,
  succDuration: number,
  lagDays: number
): number {
  switch (type) {
    case "FS":
      return predDuration + lagDays;
    case "SS":
      return lagDays;
    case "FF":
      return predDuration - succDuration + lagDays;
    case "SF":
      return -succDuration + lagDays;
  }
}

/**
 * Pure Critical Path Method (CPM) scheduler.
 * Performs cycle detection, forward pass (ES/EF), and backward pass (LS/LF/TF/isCritical).
 */
export function calculateCpmSchedule(
  projectStartDate: string,
  tasks: readonly CpmTaskInput[],
  dependencies: readonly CpmDependencyInput[]
): CpmResult {
  if (!isValidIsoDate(projectStartDate)) {
    throw new ScheduleValidationError(
      `Invalid project start date '${projectStartDate}' (expected UTC YYYY-MM-DD)`
    );
  }

  for (const task of tasks) {
    if (!Number.isInteger(task.duration_days) || task.duration_days < 0) {
      throw new ScheduleValidationError(
        `Task '${task.id}' duration_days must be a non-negative integer, got ${task.duration_days}`
      );
    }
    if (
      task.constraint_date !== undefined &&
      task.constraint_date !== null &&
      !isValidIsoDate(task.constraint_date)
    ) {
      throw new ScheduleValidationError(
        `Task '${task.id}' has invalid constraint_date '${task.constraint_date}' (expected UTC YYYY-MM-DD)`
      );
    }
  }

  for (const dep of dependencies) {
    if (!Number.isInteger(dep.lag_days)) {
      throw new ScheduleValidationError(
        `Dependency '${dep.id}' lag_days must be an integer, got ${dep.lag_days}`
      );
    }
  }

  const topoOrder = detectCyclesAndSort(tasks, dependencies);

  if (tasks.length === 0) {
    return {
      project_start_date: projectStartDate,
      project_finish_date: projectStartDate,
      project_duration_days: 0,
      tasks: new Map(),
      topological_order: [],
      critical_path_task_ids: [],
    };
  }

  const taskMap = new Map<string, CpmTaskInput>();
  const incoming = new Map<string, CpmDependencyInput[]>();
  const outgoing = new Map<string, CpmDependencyInput[]>();

  for (const task of tasks) {
    taskMap.set(task.id, task);
    incoming.set(task.id, []);
    outgoing.set(task.id, []);
  }

  for (const dep of dependencies) {
    incoming.get(dep.successor_id)!.push(dep);
    outgoing.get(dep.predecessor_id)!.push(dep);
  }

  // Forward Pass: compute ES and EF in day offsets from projectStartDate
  const es = new Map<string, number>();
  const ef = new Map<string, number>();

  for (const taskId of topoOrder) {
    const task = taskMap.get(taskId)!;
    let earliestStart = 0;

    if (task.constraint_date) {
      const constraintOffset = diffDaysUtc(projectStartDate, task.constraint_date);
      if (constraintOffset > earliestStart) {
        earliestStart = constraintOffset;
      }
    }

    for (const dep of incoming.get(taskId)!) {
      const predTask = taskMap.get(dep.predecessor_id)!;
      const predEs = es.get(dep.predecessor_id)!;
      const candidateEs =
        predEs +
        edgeWeight(dep.type, predTask.duration_days, task.duration_days, dep.lag_days);

      if (candidateEs > earliestStart) {
        earliestStart = candidateEs;
      }
    }

    es.set(taskId, earliestStart);
    ef.set(taskId, earliestStart + task.duration_days);
  }

  let projectDurationDays = 0;
  for (const finishDay of ef.values()) {
    if (finishDay > projectDurationDays) {
      projectDurationDays = finishDay;
    }
  }

  // Backward Pass: compute LS and LF in reverse topological order
  const ls = new Map<string, number>();
  const lf = new Map<string, number>();

  for (let i = topoOrder.length - 1; i >= 0; i--) {
    const taskId = topoOrder[i];
    const task = taskMap.get(taskId)!;
    let latestStart = projectDurationDays - task.duration_days;

    for (const dep of outgoing.get(taskId)!) {
      const succTask = taskMap.get(dep.successor_id)!;
      const succLs = ls.get(dep.successor_id)!;
      const candidateLs =
        succLs -
        edgeWeight(dep.type, task.duration_days, succTask.duration_days, dep.lag_days);

      if (candidateLs < latestStart) {
        latestStart = candidateLs;
      }
    }

    ls.set(taskId, latestStart);
    lf.set(taskId, latestStart + task.duration_days);
  }

  const scheduledTasks = new Map<string, CpmScheduledTask>();
  const criticalPathTaskIds: string[] = [];

  for (const taskId of topoOrder) {
    const task = taskMap.get(taskId)!;
    const esDay = es.get(taskId)!;
    const efDay = ef.get(taskId)!;
    const lsDay = ls.get(taskId)!;
    const lfDay = lf.get(taskId)!;
    const totalFloat = lsDay - esDay;
    const isCritical = totalFloat === 0;

    if (isCritical) {
      criticalPathTaskIds.push(taskId);
    }

    scheduledTasks.set(taskId, {
      id: taskId,
      duration_days: task.duration_days,
      constraint_date: task.constraint_date ?? null,
      earliest_start_day: esDay,
      earliest_finish_day: efDay,
      latest_start_day: lsDay,
      latest_finish_day: lfDay,
      earliest_start: addDaysUtc(projectStartDate, esDay),
      earliest_finish: addDaysUtc(projectStartDate, efDay),
      latest_start: addDaysUtc(projectStartDate, lsDay),
      latest_finish: addDaysUtc(projectStartDate, lfDay),
      total_float: totalFloat,
      is_critical: isCritical,
    });
  }

  return {
    project_start_date: projectStartDate,
    project_finish_date: addDaysUtc(projectStartDate, projectDurationDays),
    project_duration_days: projectDurationDays,
    tasks: scheduledTasks,
    topological_order: topoOrder,
    critical_path_task_ids: criticalPathTaskIds,
  };
}
