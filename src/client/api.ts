import type {
  DependencyRecord,
  DependencyType,
  Project,
  ProjectStatus,
  ScheduleSnapshot,
  TaskRecord,
  TaskStatus,
} from "./types";

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });

  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }

  if (!res.ok) {
    const errObj = (data ?? {}) as { error?: string; code?: string };
    throw new ApiError(
      res.status,
      errObj.error ?? `Request failed (${res.status})`,
      errObj.code
    );
  }

  return data as T;
}

export async function listProjects(): Promise<Project[]> {
  const data = await requestJson<{ projects: Project[] }>("/api/projects");
  return data.projects;
}

export async function createProject(input: {
  name: string;
  location?: string;
  start_date?: string;
  status?: ProjectStatus;
}): Promise<Project> {
  return requestJson<Project>("/api/projects", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function seedProject(
  projectId: string,
  options?: { start_date?: string; name?: string }
): Promise<{ project: Project; schedule: ScheduleSnapshot }> {
  return requestJson<{ project: Project; schedule: ScheduleSnapshot }>(
    `/api/dev/seed/${encodeURIComponent(projectId)}`,
    {
      method: "POST",
      body: options ? JSON.stringify(options) : "{}",
    }
  );
}

export async function getSchedule(projectId: string): Promise<ScheduleSnapshot> {
  return requestJson<ScheduleSnapshot>(
    `/api/projects/${encodeURIComponent(projectId)}/schedule`
  );
}

export async function createTask(
  projectId: string,
  input: {
    wbs_code: string;
    title: string;
    duration_days: number;
    constraint_date?: string | null;
    status?: TaskStatus;
  }
): Promise<{ task: TaskRecord; schedule: ScheduleSnapshot }> {
  return requestJson<{ task: TaskRecord; schedule: ScheduleSnapshot }>(
    `/api/projects/${encodeURIComponent(projectId)}/tasks`,
    {
      method: "POST",
      body: JSON.stringify(input),
    }
  );
}

export async function updateTask(
  projectId: string,
  taskId: string,
  input: Partial<{
    wbs_code: string;
    title: string;
    duration_days: number;
    constraint_date: string | null;
    status: TaskStatus;
    percent_complete: number;
  }>
): Promise<{ task: TaskRecord; schedule: ScheduleSnapshot }> {
  return requestJson<{ task: TaskRecord; schedule: ScheduleSnapshot }>(
    `/api/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(input),
    }
  );
}

export async function deleteTask(
  projectId: string,
  taskId: string
): Promise<{ deleted_task_id: string; schedule: ScheduleSnapshot }> {
  return requestJson<{ deleted_task_id: string; schedule: ScheduleSnapshot }>(
    `/api/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}`,
    {
      method: "DELETE",
    }
  );
}

export async function addDependency(
  projectId: string,
  input: {
    predecessor_id: string;
    successor_id: string;
    type: DependencyType;
    lag_days: number;
  }
): Promise<{ dependency: DependencyRecord; schedule: ScheduleSnapshot }> {
  return requestJson<{
    dependency: DependencyRecord;
    schedule: ScheduleSnapshot;
  }>(`/api/projects/${encodeURIComponent(projectId)}/dependencies`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function removeDependency(
  projectId: string,
  depId: string
): Promise<{ deleted_dependency_id: string; schedule: ScheduleSnapshot }> {
  return requestJson<{
    deleted_dependency_id: string;
    schedule: ScheduleSnapshot;
  }>(
    `/api/projects/${encodeURIComponent(projectId)}/dependencies/${encodeURIComponent(depId)}`,
    {
      method: "DELETE",
    }
  );
}
