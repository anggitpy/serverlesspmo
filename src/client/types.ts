export type ProjectStatus =
  | "planning"
  | "active"
  | "on_hold"
  | "completed"
  | "archived";

export type TaskStatus =
  | "not_started"
  | "in_progress"
  | "completed"
  | "blocked";

export type DependencyType = "FS" | "SS" | "FF" | "SF";

export interface Project {
  id: string;
  org_id: string;
  name: string;
  location: string;
  start_date: string;
  status: ProjectStatus;
  created_at: string;
}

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

export interface ScheduleSnapshot {
  project_start_date: string;
  project_finish_date: string;
  project_duration_days: number;
  tasks: TaskRecord[];
  dependencies: DependencyRecord[];
  critical_path: {
    task_ids: string[];
    task_count: number;
    total_duration_days: number;
  };
}
