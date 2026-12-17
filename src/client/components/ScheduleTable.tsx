import { useState } from "react";
import type { TaskRecord, TaskStatus } from "../types";

interface ScheduleTableProps {
  tasks: TaskRecord[];
  busyTaskId: string | null;
  onUpdateDuration: (taskId: string, durationDays: number) => Promise<void>;
  onUpdateStatus: (taskId: string, status: TaskStatus) => Promise<void>;
  onDeleteTask: (taskId: string) => Promise<void>;
}

const STATUS_OPTIONS: { value: TaskStatus; label: string }[] = [
  { value: "not_started", label: "Not Started" },
  { value: "in_progress", label: "In Progress" },
  { value: "completed", label: "Completed" },
  { value: "blocked", label: "Blocked" },
];

export function ScheduleTable({
  tasks,
  busyTaskId,
  onUpdateDuration,
  onUpdateStatus,
  onDeleteTask,
}: ScheduleTableProps) {
  const [draftDurations, setDraftDurations] = useState<Record<string, string>>(
    {}
  );

  const commitDuration = async (task: TaskRecord) => {
    const raw = draftDurations[task.id];
    if (raw === undefined) return;
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed < 0) {
      setDraftDurations((prev) => {
        const next = { ...prev };
        delete next[task.id];
        return next;
      });
      return;
    }
    if (parsed !== task.duration_days) {
      await onUpdateDuration(task.id, parsed);
    }
    setDraftDurations((prev) => {
      const next = { ...prev };
      delete next[task.id];
      return next;
    });
  };

  if (tasks.length === 0) {
    return null;
  }

  return (
    <div className="table-scroll">
      <table className="schedule-table">
        <thead>
          <tr>
            <th>WBS</th>
            <th>Title</th>
            <th>Duration (d)</th>
            <th>ES</th>
            <th>EF</th>
            <th>LS</th>
            <th>LF</th>
            <th>Total Float</th>
            <th>Critical</th>
            <th>Status</th>
            <th aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {tasks.map((task) => {
            const isBusy = busyTaskId === task.id;
            const inputValue =
              draftDurations[task.id] !== undefined
                ? draftDurations[task.id]
                : String(task.duration_days);
            const isDirty =
              draftDurations[task.id] !== undefined &&
              Number(draftDurations[task.id]) !== task.duration_days;

            return (
              <tr
                key={task.id}
                className={task.is_critical ? "row-critical" : undefined}
              >
                <td className="mono">{task.wbs_code}</td>
                <td className="task-title-cell">
                  <span>{task.title}</span>
                  {task.constraint_date && (
                    <span className="constraint-tag" title="Start No Earlier Than">
                      SNET {task.constraint_date}
                    </span>
                  )}
                </td>
                <td>
                  <div className="duration-editor">
                    <input
                      type="number"
                      min={0}
                      step={1}
                      aria-label={`Duration for ${task.title}`}
                      className="duration-input mono"
                      value={inputValue}
                      disabled={isBusy}
                      onChange={(e) =>
                        setDraftDurations((prev) => ({
                          ...prev,
                          [task.id]: e.target.value,
                        }))
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          void commitDuration(task);
                        }
                      }}
                      onBlur={() => {
                        if (isDirty) {
                          void commitDuration(task);
                        }
                      }}
                    />
                    {isDirty && (
                      <button
                        type="button"
                        className="btn-inline"
                        disabled={isBusy}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => void commitDuration(task)}
                      >
                        Save
                      </button>
                    )}
                  </div>
                </td>
                <td className="mono">{task.earliest_start}</td>
                <td className="mono">{task.earliest_finish}</td>
                <td className="mono muted">{task.latest_start}</td>
                <td className="mono muted">{task.latest_finish}</td>
                <td className="mono">
                  <span
                    className={
                      task.total_float === 0 ? "float-zero" : "float-positive"
                    }
                  >
                    {task.total_float}d
                  </span>
                </td>
                <td>
                  {task.is_critical ? (
                    <span className="badge badge-critical">CRITICAL</span>
                  ) : (
                    <span className="badge badge-slack">Slack</span>
                  )}
                </td>
                <td>
                  <select
                    aria-label={`Status for ${task.title}`}
                    className={`status-select status-${task.status}`}
                    value={task.status}
                    disabled={isBusy}
                    onChange={(e) =>
                      void onUpdateStatus(task.id, e.target.value as TaskStatus)
                    }
                  >
                    {STATUS_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <button
                    type="button"
                    className="btn-icon-danger"
                    title={`Delete ${task.title}`}
                    disabled={isBusy}
                    onClick={() => void onDeleteTask(task.id)}
                  >
                    ×
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
