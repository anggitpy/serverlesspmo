import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  addDependency,
  ApiError,
  createProject,
  createTask,
  deleteTask,
  getSchedule,
  listProjects,
  removeDependency,
  seedProject,
  updateTask,
} from "./api";
import { GanttChart } from "./components/GanttChart";
import { ScheduleTable } from "./components/ScheduleTable";
import type {
  DependencyType,
  Project,
  ScheduleSnapshot,
  TaskStatus,
} from "./types";

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

export function App() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const [schedule, setSchedule] = useState<ScheduleSnapshot | null>(null);
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [loadingSchedule, setLoadingSchedule] = useState(false);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);

  // New project toggle form
  const [showNewProject, setShowNewProject] = useState(false);
  const [newProjName, setNewProjName] = useState("");
  const [newProjLocation, setNewProjLocation] = useState("");
  const [newProjStartDate, setNewProjStartDate] = useState(todayUtc());
  const [creatingProject, setCreatingProject] = useState(false);

  // Add Task form
  const [taskWbs, setTaskWbs] = useState("");
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDuration, setTaskDuration] = useState("3");
  const [taskConstraint, setTaskConstraint] = useState("");
  const [taskStatus, setTaskStatus] = useState<TaskStatus>("not_started");
  const [taskFormError, setTaskFormError] = useState<string | null>(null);
  const [submittingTask, setSubmittingTask] = useState(false);

  // Add Dependency form
  const [predId, setPredId] = useState("");
  const [succId, setSuccId] = useState("");
  const [depType, setDepType] = useState<DependencyType>("FS");
  const [depLag, setDepLag] = useState("0");
  const [depFormError, setDepFormError] = useState<string | null>(null);
  const [submittingDep, setSubmittingDep] = useState(false);

  const loadSchedule = useCallback(async (projectId: string) => {
    if (!projectId) {
      setSchedule(null);
      return;
    }
    setLoadingSchedule(true);
    setGlobalError(null);
    try {
      const data = await getSchedule(projectId);
      setSchedule(data);
    } catch (err) {
      setGlobalError(
        err instanceof Error ? err.message : "Failed to load project schedule"
      );
    } finally {
      setLoadingSchedule(false);
    }
  }, []);

  const refreshProjects = useCallback(async (selectId?: string) => {
    setLoadingProjects(true);
    setGlobalError(null);
    try {
      const list = await listProjects();
      setProjects(list);
      const targetId =
        selectId ?? (list.length > 0 ? list[0].id : "");
      setSelectedProjectId((prev) => {
        if (selectId) return selectId;
        if (prev && list.some((p) => p.id === prev)) return prev;
        return targetId;
      });
    } catch (err) {
      setGlobalError(
        err instanceof Error ? err.message : "Failed to load projects"
      );
    } finally {
      setLoadingProjects(false);
    }
  }, []);

  useEffect(() => {
    void refreshProjects();
  }, [refreshProjects]);

  useEffect(() => {
    if (selectedProjectId) {
      setDepFormError(null);
      setTaskFormError(null);
      void loadSchedule(selectedProjectId);
    }
  }, [selectedProjectId, loadSchedule]);

  // Keep dependency dropdown defaults synchronized with available tasks
  useEffect(() => {
    const tasks = schedule?.tasks ?? [];
    if (tasks.length === 0) {
      setPredId("");
      setSuccId("");
      return;
    }
    setPredId((prev) =>
      tasks.some((t) => t.id === prev) ? prev : tasks[0].id
    );
    setSuccId((prev) =>
      tasks.some((t) => t.id === prev)
        ? prev
        : tasks[Math.min(1, tasks.length - 1)].id
    );
  }, [schedule?.tasks]);

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) ?? null,
    [projects, selectedProjectId]
  );

  const taskLookup = useMemo(() => {
    const map = new Map<string, { wbs_code: string; title: string }>();
    for (const t of schedule?.tasks ?? []) {
      map.set(t.id, { wbs_code: t.wbs_code, title: t.title });
    }
    return map;
  }, [schedule?.tasks]);

  const handleCreateProject = async (e: FormEvent) => {
    e.preventDefault();
    if (!newProjName.trim()) return;
    setCreatingProject(true);
    setGlobalError(null);
    try {
      const created = await createProject({
        name: newProjName.trim(),
        location: newProjLocation.trim(),
        start_date: newProjStartDate || todayUtc(),
        status: "active",
      });
      setNewProjName("");
      setNewProjLocation("");
      setShowNewProject(false);
      await refreshProjects(created.id);
    } catch (err) {
      setGlobalError(
        err instanceof Error ? err.message : "Failed to create project"
      );
    } finally {
      setCreatingProject(false);
    }
  };

  const handleSeedDemo = async () => {
    const targetId = selectedProjectId || "demo-construction-site";
    setSeeding(true);
    setGlobalError(null);
    setDepFormError(null);
    try {
      const result = await seedProject(targetId);
      setSchedule(result.schedule);
      if (!selectedProjectId) {
        await refreshProjects(result.project.id);
      }
    } catch (err) {
      setGlobalError(
        err instanceof Error ? err.message : "Failed to seed project schedule"
      );
    } finally {
      setSeeding(false);
    }
  };

  const handleUpdateDuration = async (taskId: string, durationDays: number) => {
    if (!selectedProjectId) return;
    setBusyTaskId(taskId);
    setGlobalError(null);
    try {
      const res = await updateTask(selectedProjectId, taskId, {
        duration_days: durationDays,
      });
      setSchedule(res.schedule);
    } catch (err) {
      setGlobalError(
        err instanceof Error ? err.message : "Failed to update task duration"
      );
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleUpdateStatus = async (taskId: string, status: TaskStatus) => {
    if (!selectedProjectId) return;
    setBusyTaskId(taskId);
    setGlobalError(null);
    try {
      const res = await updateTask(selectedProjectId, taskId, { status });
      setSchedule(res.schedule);
    } catch (err) {
      setGlobalError(
        err instanceof Error ? err.message : "Failed to update task status"
      );
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    if (!selectedProjectId) return;
    setBusyTaskId(taskId);
    setGlobalError(null);
    try {
      const res = await deleteTask(selectedProjectId, taskId);
      setSchedule(res.schedule);
    } catch (err) {
      setGlobalError(
        err instanceof Error ? err.message : "Failed to delete task"
      );
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleAddTask = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedProjectId) return;
    setTaskFormError(null);

    const durationNum = Number(taskDuration);
    if (!Number.isInteger(durationNum) || durationNum < 0) {
      setTaskFormError("Duration must be a non-negative integer (days).");
      return;
    }

    setSubmittingTask(true);
    try {
      const res = await createTask(selectedProjectId, {
        wbs_code: taskWbs.trim(),
        title: taskTitle.trim(),
        duration_days: durationNum,
        constraint_date: taskConstraint.trim() || null,
        status: taskStatus,
      });
      setSchedule(res.schedule);
      setTaskWbs("");
      setTaskTitle("");
      setTaskDuration("3");
      setTaskConstraint("");
      setTaskStatus("not_started");
    } catch (err) {
      setTaskFormError(
        err instanceof Error ? err.message : "Failed to add task"
      );
    } finally {
      setSubmittingTask(false);
    }
  };

  const handleAddDependency = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedProjectId) return;
    setDepFormError(null);

    const lagNum = Number(depLag);
    if (!Number.isInteger(lagNum)) {
      setDepFormError("Lag must be an integer (negative values for lead time).");
      return;
    }

    setSubmittingDep(true);
    try {
      const res = await addDependency(selectedProjectId, {
        predecessor_id: predId,
        successor_id: succId,
        type: depType,
        lag_days: lagNum,
      });
      setSchedule(res.schedule);
      setDepLag("0");
    } catch (err) {
      if (err instanceof ApiError) {
        setDepFormError(err.message);
      } else {
        setDepFormError(
          err instanceof Error ? err.message : "Failed to add dependency"
        );
      }
    } finally {
      setSubmittingDep(false);
    }
  };

  const handleRemoveDependency = async (depId: string) => {
    if (!selectedProjectId) return;
    setDepFormError(null);
    try {
      const res = await removeDependency(selectedProjectId, depId);
      setSchedule(res.schedule);
    } catch (err) {
      setDepFormError(
        err instanceof Error ? err.message : "Failed to remove dependency"
      );
    }
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">CPM</span>
          <div>
            <h1>Construction Schedule Engine</h1>
            <p className="subtitle">
              Strict Dependencies (FS/SS/FF/SF) · SQLite Durable Objects · UTC ISO Dates
            </p>
          </div>
        </div>

        <div className="project-controls">
          <label className="selector-label" htmlFor="project-select">
            Project
          </label>
          <select
            id="project-select"
            className="project-select"
            value={selectedProjectId}
            disabled={loadingProjects}
            onChange={(e) => setSelectedProjectId(e.target.value)}
          >
            {projects.length === 0 && (
              <option value="">No projects yet</option>
            )}
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.start_date})
              </option>
            ))}
          </select>

          <button
            type="button"
            className="btn-secondary"
            onClick={() => setShowNewProject((v) => !v)}
          >
            {showNewProject ? "Cancel" : "+ New Project"}
          </button>

          <button
            type="button"
            className="btn-primary"
            disabled={seeding}
            onClick={() => void handleSeedDemo()}
          >
            {seeding ? "Seeding..." : "Seed 10-Task Demo"}
          </button>
        </div>
      </header>

      {showNewProject && (
        <section className="card new-project-bar">
          <form className="inline-form" onSubmit={(e) => void handleCreateProject(e)}>
            <div className="field">
              <label htmlFor="proj-name">Project Name</label>
              <input
                id="proj-name"
                type="text"
                required
                placeholder="e.g. Harbor Logistics Hub"
                value={newProjName}
                onChange={(e) => setNewProjName(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="proj-location">Location</label>
              <input
                id="proj-location"
                type="text"
                placeholder="e.g. Seattle, WA"
                value={newProjLocation}
                onChange={(e) => setNewProjLocation(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="proj-start">Start Date (UTC)</label>
              <input
                id="proj-start"
                type="date"
                required
                value={newProjStartDate}
                onChange={(e) => setNewProjStartDate(e.target.value)}
              />
            </div>
            <button
              type="submit"
              className="btn-primary"
              disabled={creatingProject}
            >
              {creatingProject ? "Creating..." : "Create Project"}
            </button>
          </form>
        </section>
      )}

      {globalError && (
        <div className="alert alert-error" role="alert">
          <strong>Error:</strong> {globalError}
        </div>
      )}

      {selectedProject && schedule && (
        <>
          <section className="kpi-grid">
            <div className="kpi-card">
              <span className="kpi-label">Project Start</span>
              <span className="kpi-value mono">{schedule.project_start_date}</span>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">Projected Finish</span>
              <span className="kpi-value mono">{schedule.project_finish_date}</span>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">Total Duration</span>
              <span className="kpi-value mono">
                {schedule.project_duration_days} days
              </span>
            </div>
            <div className="kpi-card kpi-critical">
              <span className="kpi-label">Critical Path Tasks</span>
              <span className="kpi-value mono">
                {schedule.critical_path.task_count} / {schedule.tasks.length}
              </span>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">Dependencies</span>
              <span className="kpi-value mono">
                {schedule.dependencies.length}
              </span>
            </div>
          </section>

          <section className="card">
            <div className="section-header">
              <h2>Gantt Timeline</h2>
              <span className="section-meta">
                {selectedProject.name}
                {selectedProject.location ? ` · ${selectedProject.location}` : ""}
              </span>
            </div>
            {loadingSchedule ? (
              <div className="empty-state">Calculating CPM schedule...</div>
            ) : (
              <GanttChart schedule={schedule} />
            )}
          </section>

          <section className="card">
            <div className="section-header">
              <h2>Task Schedule (CPM)</h2>
              <span className="section-meta">
                Edit any duration inline and press Enter to recalculate immediately
              </span>
            </div>
            <ScheduleTable
              tasks={schedule.tasks}
              busyTaskId={busyTaskId}
              onUpdateDuration={handleUpdateDuration}
              onUpdateStatus={handleUpdateStatus}
              onDeleteTask={handleDeleteTask}
            />
          </section>

          <section className="forms-grid">
            <div className="card">
              <h2>Add Task</h2>
              {taskFormError && (
                <div className="alert alert-error" role="alert">
                  {taskFormError}
                </div>
              )}
              <form className="stack-form" onSubmit={(e) => void handleAddTask(e)}>
                <div className="form-row">
                  <div className="field">
                    <label htmlFor="task-wbs">WBS Code</label>
                    <input
                      id="task-wbs"
                      type="text"
                      required
                      placeholder="e.g. 5.2"
                      value={taskWbs}
                      onChange={(e) => setTaskWbs(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="task-duration">Duration (days)</label>
                    <input
                      id="task-duration"
                      type="number"
                      min={0}
                      step={1}
                      required
                      value={taskDuration}
                      onChange={(e) => setTaskDuration(e.target.value)}
                    />
                  </div>
                </div>

                <div className="field">
                  <label htmlFor="task-title">Task Title</label>
                  <input
                    id="task-title"
                    type="text"
                    required
                    placeholder="e.g. Exterior Landscaping"
                    value={taskTitle}
                    onChange={(e) => setTaskTitle(e.target.value)}
                  />
                </div>

                <div className="form-row">
                  <div className="field">
                    <label htmlFor="task-constraint">
                      Constraint Date (SNET, optional)
                    </label>
                    <input
                      id="task-constraint"
                      type="date"
                      value={taskConstraint}
                      onChange={(e) => setTaskConstraint(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="task-status">Status</label>
                    <select
                      id="task-status"
                      value={taskStatus}
                      onChange={(e) =>
                        setTaskStatus(e.target.value as TaskStatus)
                      }
                    >
                      <option value="not_started">Not Started</option>
                      <option value="in_progress">In Progress</option>
                      <option value="completed">Completed</option>
                      <option value="blocked">Blocked</option>
                    </select>
                  </div>
                </div>

                <button
                  type="submit"
                  className="btn-primary"
                  disabled={submittingTask}
                >
                  {submittingTask ? "Adding..." : "Add Task"}
                </button>
              </form>
            </div>

            <div className="card">
              <h2>Add Dependency</h2>
              {depFormError && (
                <div className="alert alert-error" role="alert">
                  <strong>Dependency Rejected:</strong> {depFormError}
                </div>
              )}
              <form
                className="stack-form"
                onSubmit={(e) => void handleAddDependency(e)}
              >
                <div className="field">
                  <label htmlFor="dep-pred">Predecessor</label>
                  <select
                    id="dep-pred"
                    value={predId}
                    disabled={schedule.tasks.length === 0}
                    onChange={(e) => setPredId(e.target.value)}
                  >
                    {schedule.tasks.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.wbs_code} — {t.title}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="dep-succ">Successor</label>
                  <select
                    id="dep-succ"
                    value={succId}
                    disabled={schedule.tasks.length === 0}
                    onChange={(e) => setSuccId(e.target.value)}
                  >
                    {schedule.tasks.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.wbs_code} — {t.title}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="form-row">
                  <div className="field">
                    <label htmlFor="dep-type">Link Type</label>
                    <select
                      id="dep-type"
                      value={depType}
                      onChange={(e) =>
                        setDepType(e.target.value as DependencyType)
                      }
                    >
                      <option value="FS">FS — Finish-to-Start</option>
                      <option value="SS">SS — Start-to-Start</option>
                      <option value="FF">FF — Finish-to-Finish</option>
                      <option value="SF">SF — Start-to-Finish</option>
                    </select>
                  </div>

                  <div className="field">
                    <label htmlFor="dep-lag">Lag / Lead (days)</label>
                    <input
                      id="dep-lag"
                      type="number"
                      step={1}
                      required
                      value={depLag}
                      onChange={(e) => setDepLag(e.target.value)}
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  className="btn-primary"
                  disabled={submittingDep || schedule.tasks.length === 0}
                >
                  {submittingDep ? "Linking..." : "Add Dependency"}
                </button>
              </form>

              {schedule.dependencies.length > 0 && (
                <div className="dep-list-wrap">
                  <h3>Active Dependencies ({schedule.dependencies.length})</h3>
                  <ul className="dep-list">
                    {schedule.dependencies.map((dep) => {
                      const pred = taskLookup.get(dep.predecessor_id);
                      const succ = taskLookup.get(dep.successor_id);
                      const lagStr =
                        dep.lag_days === 0
                          ? ""
                          : dep.lag_days > 0
                            ? ` +${dep.lag_days}d`
                            : ` ${dep.lag_days}d`;
                      return (
                        <li key={dep.id} className="dep-item">
                          <span className="dep-text">
                            <strong>
                              {pred ? `${pred.wbs_code} ${pred.title}` : dep.predecessor_id}
                            </strong>{" "}
                            <span className="dep-pill mono">
                              {dep.type}
                              {lagStr}
                            </span>{" "}
                            <strong>
                              {succ ? `${succ.wbs_code} ${succ.title}` : dep.successor_id}
                            </strong>
                          </span>
                          <button
                            type="button"
                            className="btn-icon-danger"
                            title="Remove dependency"
                            onClick={() => void handleRemoveDependency(dep.id)}
                          >
                            ×
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
          </section>
        </>
      )}

      {!loadingProjects && !selectedProject && (
        <section className="card empty-state">
          Create a project or click <strong>Seed 10-Task Demo</strong> above to
          get started.
        </section>
      )}
    </div>
  );
}
