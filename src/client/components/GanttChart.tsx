import type { DependencyRecord, ScheduleSnapshot, TaskRecord } from "../types";
import { addDaysUtc, diffDaysUtc } from "../../utils/date";

interface GanttChartProps {
  schedule: ScheduleSnapshot;
}

const LABEL_COL_WIDTH = 230;
const ROW_HEIGHT = 38;
const HEADER_HEIGHT = 44;
const BAR_HEIGHT = 20;
const RIGHT_PADDING = 36;
const MIN_DAY_WIDTH = 16;

function computeDayWidth(totalDays: number): number {
  if (totalDays <= 20) return 32;
  if (totalDays <= 40) return 24;
  if (totalDays <= 65) return 18;
  return MIN_DAY_WIDTH;
}

function formatShortDate(iso: string): string {
  // iso is YYYY-MM-DD in UTC
  const [, month, day] = iso.split("-");
  return `${month}/${day}`;
}

export function GanttChart({ schedule }: GanttChartProps) {
  const { tasks, dependencies, project_start_date, project_duration_days } =
    schedule;

  if (tasks.length === 0) {
    return (
      <div className="empty-state">
        No tasks yet. Add a task below or click <strong>Seed 10-Task Demo</strong>{" "}
        to populate a construction schedule.
      </div>
    );
  }

  const totalSpanDays = Math.max(project_duration_days, 10);
  const dayWidth = computeDayWidth(totalSpanDays);
  const timelineWidth = totalSpanDays * dayWidth;
  const svgWidth = LABEL_COL_WIDTH + timelineWidth + RIGHT_PADDING;
  const svgHeight = HEADER_HEIGHT + tasks.length * ROW_HEIGHT + 12;

  const tickStep = totalSpanDays <= 25 ? 2 : totalSpanDays <= 60 ? 5 : 10;
  const ticks: number[] = [];
  for (let d = 0; d <= totalSpanDays; d += tickStep) {
    ticks.push(d);
  }
  if (ticks[ticks.length - 1] !== totalSpanDays) {
    ticks.push(totalSpanDays);
  }

  const rowIndexByTaskId = new Map<string, number>();
  const taskById = new Map<string, TaskRecord>();
  tasks.forEach((task, idx) => {
    rowIndexByTaskId.set(task.id, idx);
    taskById.set(task.id, task);
  });

  const barCoords = (task: TaskRecord) => {
    const startDay = diffDaysUtc(project_start_date, task.earliest_start);
    const finishDay = diffDaysUtc(project_start_date, task.earliest_finish);
    const lateFinishDay = diffDaysUtc(project_start_date, task.latest_finish);
    const x = LABEL_COL_WIDTH + startDay * dayWidth;
    const width = Math.max((finishDay - startDay) * dayWidth, 6);
    const floatWidth = Math.max((lateFinishDay - finishDay) * dayWidth, 0);
    return { x, width, floatWidth, startDay, finishDay };
  };

  const renderDependencyPath = (dep: DependencyRecord) => {
    const predIdx = rowIndexByTaskId.get(dep.predecessor_id);
    const succIdx = rowIndexByTaskId.get(dep.successor_id);
    const pred = taskById.get(dep.predecessor_id);
    const succ = taskById.get(dep.successor_id);
    if (predIdx === undefined || succIdx === undefined || !pred || !succ) {
      return null;
    }

    const pBar = barCoords(pred);
    const sBar = barCoords(succ);

    const startX =
      dep.type === "SS" || dep.type === "SF" ? pBar.x : pBar.x + pBar.width;
    const startY = HEADER_HEIGHT + predIdx * ROW_HEIGHT + ROW_HEIGHT / 2;

    const endX =
      dep.type === "FF" || dep.type === "SF" ? sBar.x + sBar.width : sBar.x;
    const endY = HEADER_HEIGHT + succIdx * ROW_HEIGHT + ROW_HEIGHT / 2;

    const isCriticalLink = pred.is_critical && succ.is_critical;
    const stroke = isCriticalLink ? "#dc2626" : "#64748b";
    const marker = isCriticalLink ? "url(#arrow-critical)" : "url(#arrow-normal)";

    const elbowOffset = 8;
    let d: string;
    if (endX >= startX + elbowOffset) {
      const midX = startX + Math.min(elbowOffset, (endX - startX) / 2);
      d = `M ${startX} ${startY} L ${midX} ${startY} L ${midX} ${endY} L ${endX - 4} ${endY}`;
    } else {
      const dir = endY >= startY ? 1 : -1;
      const midY = startY + dir * (ROW_HEIGHT / 2);
      d = `M ${startX} ${startY} L ${startX + elbowOffset} ${startY} L ${startX + elbowOffset} ${midY} L ${endX - elbowOffset} ${midY} L ${endX - elbowOffset} ${endY} L ${endX - 4} ${endY}`;
    }

    return (
      <path
        key={dep.id}
        d={d}
        fill="none"
        stroke={stroke}
        strokeWidth={isCriticalLink ? 1.5 : 1.1}
        strokeOpacity={isCriticalLink ? 0.7 : 0.45}
        markerEnd={marker}
      />
    );
  };

  return (
    <div className="gantt-wrapper">
      <div className="gantt-legend">
        <span className="legend-item">
          <span className="legend-swatch swatch-critical" />
          Critical Path (Float = 0d)
        </span>
        <span className="legend-item">
          <span className="legend-swatch swatch-normal" />
          Non-Critical Task
        </span>
        <span className="legend-item">
          <span className="legend-swatch swatch-float" />
          Total Float (Slack)
        </span>
      </div>

      <div className="gantt-scroll">
        <svg
          width={svgWidth}
          height={svgHeight}
          className="gantt-svg"
          role="img"
          aria-label="Project CPM Gantt Timeline"
        >
          <defs>
            <marker
              id="arrow-critical"
              viewBox="0 0 8 8"
              refX="6"
              refY="4"
              markerWidth="6"
              markerHeight="6"
              orient="auto"
            >
              <path d="M 0 1 L 7 4 L 0 7 z" fill="#dc2626" />
            </marker>
            <marker
              id="arrow-normal"
              viewBox="0 0 8 8"
              refX="6"
              refY="4"
              markerWidth="6"
              markerHeight="6"
              orient="auto"
            >
              <path d="M 0 1 L 7 4 L 0 7 z" fill="#64748b" />
            </marker>
          </defs>

          {/* Header background */}
          <rect
            x={0}
            y={0}
            width={svgWidth}
            height={HEADER_HEIGHT}
            fill="#f8fafc"
          />
          <line
            x1={0}
            y1={HEADER_HEIGHT}
            x2={svgWidth}
            y2={HEADER_HEIGHT}
            stroke="#cbd5e1"
            strokeWidth={1}
          />
          <text
            x={12}
            y={27}
            className="gantt-header-label"
          >
            WBS / Task
          </text>

          {/* Vertical grid lines and date ticks */}
          {ticks.map((day) => {
            const x = LABEL_COL_WIDTH + day * dayWidth;
            const dateLabel = formatShortDate(
              addDaysUtc(project_start_date, day)
            );
            return (
              <g key={day}>
                <line
                  x1={x}
                  y1={HEADER_HEIGHT}
                  x2={x}
                  y2={svgHeight}
                  stroke="#e2e8f0"
                  strokeDasharray={day === 0 ? undefined : "3 3"}
                  strokeWidth={1}
                />
                <text x={x + 2} y={18} className="gantt-tick-day">
                  D{day}
                </text>
                <text x={x + 2} y={34} className="gantt-tick-date">
                  {dateLabel}
                </text>
              </g>
            );
          })}

          {/* Separator between task labels and timeline */}
          <line
            x1={LABEL_COL_WIDTH}
            y1={0}
            x2={LABEL_COL_WIDTH}
            y2={svgHeight}
            stroke="#cbd5e1"
            strokeWidth={1}
          />

          {/* Alternating row backgrounds */}
          {tasks.map((task, idx) => {
            const y = HEADER_HEIGHT + idx * ROW_HEIGHT;
            return (
              <g key={`row-${task.id}`}>
                <rect
                  x={0}
                  y={y}
                  width={svgWidth}
                  height={ROW_HEIGHT}
                  fill={idx % 2 === 0 ? "#ffffff" : "#f8fafc"}
                />
                <line
                  x1={0}
                  y1={y + ROW_HEIGHT}
                  x2={svgWidth}
                  y2={y + ROW_HEIGHT}
                  stroke="#f1f5f9"
                  strokeWidth={1}
                />
              </g>
            );
          })}

          {/* Dependency arrows behind bars */}
          <g>{dependencies.map(renderDependencyPath)}</g>

          {/* Task labels and bars */}
          {tasks.map((task, idx) => {
            const y = HEADER_HEIGHT + idx * ROW_HEIGHT;
            const barY = y + (ROW_HEIGHT - BAR_HEIGHT) / 2;
            const { x, width, floatWidth } = barCoords(task);
            const fill = task.is_critical ? "#dc2626" : "#2563eb";
            const stroke = task.is_critical ? "#991b1b" : "#1d4ed8";
            const truncatedTitle =
              task.title.length > 22
                ? `${task.title.slice(0, 21)}…`
                : task.title;

            return (
              <g key={task.id} data-task-id={task.id}>
                <text x={12} y={y + 23} className="gantt-task-wbs">
                  {task.wbs_code}
                </text>
                <text x={54} y={y + 23} className="gantt-task-title">
                  {truncatedTitle}
                </text>

                {/* Total float extension for non-critical tasks */}
                {floatWidth > 0 && (
                  <rect
                    x={x + width}
                    y={barY + 4}
                    width={floatWidth}
                    height={BAR_HEIGHT - 8}
                    rx={3}
                    fill="#93c5fd"
                    fillOpacity={0.45}
                    stroke="#3b82f6"
                    strokeDasharray="3 2"
                    strokeWidth={1}
                  >
                    <title>{`${task.title} — Total Float: ${task.total_float}d (LF ${task.latest_finish})`}</title>
                  </rect>
                )}

                {/* Main task bar */}
                <rect
                  x={x}
                  y={barY}
                  width={width}
                  height={BAR_HEIGHT}
                  rx={4}
                  fill={fill}
                  stroke={stroke}
                  strokeWidth={1}
                >
                  <title>
                    {`${task.wbs_code} ${task.title}\nDuration: ${task.duration_days}d\nES: ${task.earliest_start} → EF: ${task.earliest_finish}\nLS: ${task.latest_start} → LF: ${task.latest_finish}\nFloat: ${task.total_float}d (${task.is_critical ? "CRITICAL" : "Non-critical"})`}
                  </title>
                </rect>

                {/* Duration badge on or beside bar */}
                <text
                  x={width >= 34 ? x + width / 2 : x + width + floatWidth + 6}
                  y={barY + 14}
                  textAnchor={width >= 34 ? "middle" : "start"}
                  className={
                    width >= 34 ? "gantt-bar-label-inside" : "gantt-bar-label-outside"
                  }
                >
                  {task.duration_days}d
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
