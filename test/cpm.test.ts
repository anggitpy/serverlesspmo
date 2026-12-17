import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import {
  calculateCpmSchedule,
  CycleDetectedError,
  detectCyclesAndSort,
  type CpmDependencyInput,
  type CpmTaskInput,
} from "../src/scheduler/cpm";
import type { ScheduleSnapshot } from "../src/durable-objects/project-scheduler";

describe("CPM Scheduling Engine (src/scheduler/cpm.ts)", () => {
  it("computes a valid Finish-to-Start (FS) chain with positive lag", () => {
    const tasks: CpmTaskInput[] = [
      { id: "A", wbs_code: "1.1", title: "Site Prep", duration_days: 5 },
      { id: "B", wbs_code: "1.2", title: "Concrete Pour", duration_days: 3 },
      { id: "C", wbs_code: "1.3", title: "Framing", duration_days: 4 },
    ];
    const dependencies: CpmDependencyInput[] = [
      { id: "d1", predecessor_id: "A", successor_id: "B", type: "FS", lag_days: 2 },
      { id: "d2", predecessor_id: "B", successor_id: "C", type: "FS", lag_days: 1 },
    ];

    const result = calculateCpmSchedule("2027-01-01", tasks, dependencies);

    // Total: A(0..5) +2 lag -> B(7..10) +1 lag -> C(11..15)
    expect(result.project_start_date).toBe("2027-01-01");
    expect(result.project_finish_date).toBe("2027-01-16");
    expect(result.project_duration_days).toBe(15);

    const a = result.tasks.get("A")!;
    const b = result.tasks.get("B")!;
    const c = result.tasks.get("C")!;

    expect(a.earliest_start).toBe("2027-01-01");
    expect(a.earliest_finish).toBe("2027-01-06");
    expect(a.latest_start).toBe("2027-01-01");
    expect(a.latest_finish).toBe("2027-01-06");
    expect(a.total_float).toBe(0);
    expect(a.is_critical).toBe(true);

    expect(b.earliest_start).toBe("2027-01-08");
    expect(b.earliest_finish).toBe("2027-01-11");
    expect(b.total_float).toBe(0);
    expect(b.is_critical).toBe(true);

    expect(c.earliest_start).toBe("2027-01-12");
    expect(c.earliest_finish).toBe("2027-01-16");
    expect(c.total_float).toBe(0);
    expect(c.is_critical).toBe(true);

    expect(result.critical_path_task_ids).toEqual(["A", "B", "C"]);
  });

  it("rejects circular dependencies (A -> B -> C -> A) with a clear error", () => {
    const tasks: CpmTaskInput[] = [
      { id: "A", wbs_code: "1.1", title: "Task A", duration_days: 3 },
      { id: "B", wbs_code: "1.2", title: "Task B", duration_days: 4 },
      { id: "C", wbs_code: "1.3", title: "Task C", duration_days: 2 },
    ];
    const cyclicDeps: CpmDependencyInput[] = [
      { id: "d1", predecessor_id: "A", successor_id: "B", type: "FS", lag_days: 0 },
      { id: "d2", predecessor_id: "B", successor_id: "C", type: "FS", lag_days: 0 },
      { id: "d3", predecessor_id: "C", successor_id: "A", type: "FS", lag_days: 0 },
    ];

    expect(() => detectCyclesAndSort(tasks, cyclicDeps)).toThrow(CycleDetectedError);
    expect(() =>
      calculateCpmSchedule("2027-01-01", tasks, cyclicDeps)
    ).toThrow(/Circular dependency detected/i);

    try {
      calculateCpmSchedule("2027-01-01", tasks, cyclicDeps);
    } catch (err) {
      expect(err).toBeInstanceOf(CycleDetectedError);
      const cycleErr = err as CycleDetectedError;
      expect(cycleErr.cycle).toEqual(["A", "B", "C", "A"]);
    }
  });

  it("rejects self-referencing dependencies (A -> A)", () => {
    const tasks: CpmTaskInput[] = [
      { id: "A", wbs_code: "1.1", title: "Task A", duration_days: 3 },
    ];
    const selfDep: CpmDependencyInput[] = [
      { id: "d1", predecessor_id: "A", successor_id: "A", type: "FS", lag_days: 0 },
    ];

    expect(() => calculateCpmSchedule("2027-01-01", tasks, selfDep)).toThrow(
      CycleDetectedError
    );
  });

  it("calculates exact float on a diamond graph (one critical path, one path with slack)", () => {
    //        -> B (10d) ->
    // A (4d)                D (5d)
    //        -> C (3d)  ->
    // Critical path: A -> B -> D (4 + 10 + 5 = 19d)
    // Slack on C: 10 - 3 = 7d
    const tasks: CpmTaskInput[] = [
      { id: "A", wbs_code: "1.0", title: "Foundation", duration_days: 4 },
      { id: "B", wbs_code: "2.1", title: "Structural Steel", duration_days: 10 },
      { id: "C", wbs_code: "2.2", title: "Site Utilities", duration_days: 3 },
      { id: "D", wbs_code: "3.0", title: "Final Inspection", duration_days: 5 },
    ];
    const dependencies: CpmDependencyInput[] = [
      { id: "d1", predecessor_id: "A", successor_id: "B", type: "FS", lag_days: 0 },
      { id: "d2", predecessor_id: "A", successor_id: "C", type: "FS", lag_days: 0 },
      { id: "d3", predecessor_id: "B", successor_id: "D", type: "FS", lag_days: 0 },
      { id: "d4", predecessor_id: "C", successor_id: "D", type: "FS", lag_days: 0 },
    ];

    const result = calculateCpmSchedule("2027-02-01", tasks, dependencies);

    expect(result.project_duration_days).toBe(19);
    expect(result.project_finish_date).toBe("2027-02-20");

    const a = result.tasks.get("A")!;
    const b = result.tasks.get("B")!;
    const c = result.tasks.get("C")!;
    const d = result.tasks.get("D")!;

    expect(a.total_float).toBe(0);
    expect(a.is_critical).toBe(true);

    expect(b.earliest_start_day).toBe(4);
    expect(b.earliest_finish_day).toBe(14);
    expect(b.total_float).toBe(0);
    expect(b.is_critical).toBe(true);

    expect(c.earliest_start_day).toBe(4);
    expect(c.earliest_finish_day).toBe(7);
    expect(c.latest_start_day).toBe(11);
    expect(c.latest_finish_day).toBe(14);
    expect(c.earliest_start).toBe("2027-02-05");
    expect(c.earliest_finish).toBe("2027-02-08");
    expect(c.latest_start).toBe("2027-02-12");
    expect(c.latest_finish).toBe("2027-02-15");
    expect(c.total_float).toBe(7);
    expect(c.is_critical).toBe(false);

    expect(d.earliest_start_day).toBe(14);
    expect(d.earliest_finish_day).toBe(19);
    expect(d.total_float).toBe(0);
    expect(d.is_critical).toBe(true);

    expect(result.critical_path_task_ids).toEqual(["A", "B", "D"]);
  });

  it("supports SS, FF, SF dependencies and negative lag (lead)", () => {
    const tasks: CpmTaskInput[] = [
      { id: "A", title: "Excavation", duration_days: 6 },
      { id: "B", title: "Shoring (SS+2)", duration_days: 4 },
      { id: "C", title: "Dewatering (FF+1)", duration_days: 3 },
      { id: "D", title: "Backfill (FS-2 lead)", duration_days: 4 },
      { id: "E", title: "Guard Shift (SF+10)", duration_days: 3 },
    ];
    const dependencies: CpmDependencyInput[] = [
      // B starts >= ES(A) + 2 = 2, finishes 6
      { id: "d1", predecessor_id: "A", successor_id: "B", type: "SS", lag_days: 2 },
      // C finishes >= EF(A) + 1 = 7 => ES(C) = 4, EF(C) = 7
      { id: "d2", predecessor_id: "A", successor_id: "C", type: "FF", lag_days: 1 },
      // D starts >= EF(C) - 2 = 5, finishes 9
      { id: "d3", predecessor_id: "C", successor_id: "D", type: "FS", lag_days: -2 },
      // E finishes >= ES(A) + 10 = 10 => ES(E) = 7, EF(E) = 10
      { id: "d4", predecessor_id: "A", successor_id: "E", type: "SF", lag_days: 10 },
    ];

    const result = calculateCpmSchedule("2027-03-01", tasks, dependencies);

    expect(result.project_duration_days).toBe(10);
    expect(result.tasks.get("B")!.earliest_start_day).toBe(2);
    expect(result.tasks.get("B")!.earliest_finish_day).toBe(6);
    expect(result.tasks.get("C")!.earliest_start_day).toBe(4);
    expect(result.tasks.get("C")!.earliest_finish_day).toBe(7);
    expect(result.tasks.get("D")!.earliest_start_day).toBe(5);
    expect(result.tasks.get("D")!.earliest_finish_day).toBe(9);
    expect(result.tasks.get("E")!.earliest_start_day).toBe(7);
    expect(result.tasks.get("E")!.earliest_finish_day).toBe(10);
    expect(result.tasks.get("E")!.is_critical).toBe(true);
    expect(result.tasks.get("A")!.is_critical).toBe(true);
    expect(result.tasks.get("D")!.total_float).toBe(1);
  });
});

describe("ProjectSchedulerDO SQLite storage & cycle rollback", () => {
  it("persists tasks/dependencies, rejects cycles with rollback, and recalculates on duration edit", async () => {
    const id = env.PROJECT_DO.idFromName("test-project-cpm-do");
    const stub = env.PROJECT_DO.get(id);

    // Create 3 tasks
    const resA = await stub.fetch("http://do/tasks?start_date=2027-04-01", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "t1",
        wbs_code: "1.1",
        title: "Site Prep",
        duration_days: 4,
      }),
    });
    expect(resA.status).toBe(201);

    const resB = await stub.fetch("http://do/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "t2",
        wbs_code: "1.2",
        title: "Footings",
        duration_days: 6,
      }),
    });
    expect(resB.status).toBe(201);

    const resC = await stub.fetch("http://do/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "t3",
        wbs_code: "1.3",
        title: "Framing",
        duration_days: 5,
      }),
    });
    expect(resC.status).toBe(201);

    // Link t1 -> t2 (FS, lag 1) and t2 -> t3 (FS, lag 0)
    const dep1 = await stub.fetch("http://do/dependencies", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        predecessor_id: "t1",
        successor_id: "t2",
        type: "FS",
        lag_days: 1,
      }),
    });
    expect(dep1.status).toBe(201);

    const dep2 = await stub.fetch("http://do/dependencies", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        predecessor_id: "t2",
        successor_id: "t3",
        type: "FS",
        lag_days: 0,
      }),
    });
    expect(dep2.status).toBe(201);

    // Attempt circular dependency t3 -> t1: must fail with 400 and rollback
    const cycleRes = await stub.fetch("http://do/dependencies", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        predecessor_id: "t3",
        successor_id: "t1",
        type: "FS",
        lag_days: 0,
      }),
    });
    expect(cycleRes.status).toBe(400);
    const cycleBody = await cycleRes.json<{ error: string; code: string }>();
    expect(cycleBody.code).toBe("CYCLE_DETECTED");
    expect(cycleBody.error).toMatch(/Circular dependency detected/i);

    // Confirm schedule still has only 2 valid dependencies and total duration = 4 + 1 + 6 + 5 = 16
    const schedRes = await stub.fetch("http://do/schedule");
    expect(schedRes.status).toBe(200);
    const schedule = await schedRes.json<ScheduleSnapshot>();
    expect(schedule.dependencies).toHaveLength(2);
    expect(schedule.project_duration_days).toBe(16);
    expect(schedule.project_finish_date).toBe("2027-04-17");

    // Extend t1 duration from 4 to 7 (+3 days) and confirm downstream t3 shifts by +3 days
    const patchRes = await stub.fetch("http://do/tasks/t1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ duration_days: 7 }),
    });
    expect(patchRes.status).toBe(200);
    const updated = await patchRes.json<{ schedule: ScheduleSnapshot }>();
    expect(updated.schedule.project_duration_days).toBe(19);
    expect(updated.schedule.project_finish_date).toBe("2027-04-20");

    const t3 = updated.schedule.tasks.find((t) => t.id === "t3")!;
    expect(t3.earliest_start).toBe("2027-04-15");
    expect(t3.earliest_finish).toBe("2027-04-20");
    expect(t3.is_critical).toBe(true);
  });
});
