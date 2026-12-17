import { describe, expect, it } from "vitest";
import { buildConstructionSeedSchedule } from "../src/seed/construction-schedule";
import { calculateCpmSchedule } from "../src/scheduler/cpm";

describe("10-task Construction Seed Schedule", () => {
  it("computes valid critical path and non-critical slack paths with mixed FS/SS dependencies", () => {
    const seed = buildConstructionSeedSchedule("2027-01-01");
    expect(seed.tasks).toHaveLength(10);

    const depTypes = new Set(seed.dependencies.map((d) => d.type));
    expect(depTypes.has("FS")).toBe(true);
    expect(depTypes.has("SS")).toBe(true);

    const result = calculateCpmSchedule(
      seed.project_start_date,
      seed.tasks.map((t) => ({
        id: t.id!,
        wbs_code: t.wbs_code,
        title: t.title,
        duration_days: t.duration_days,
        constraint_date: t.constraint_date,
      })),
      seed.dependencies.map((d) => ({
        id: d.id!,
        predecessor_id: d.predecessor_id,
        successor_id: d.successor_id,
        type: d.type!,
        lag_days: d.lag_days!,
      }))
    );

    expect(result.project_duration_days).toBe(47);
    expect(result.project_finish_date).toBe("2027-02-17");

    // Critical path tasks have 0 float
    expect(result.tasks.get("t-01")!.is_critical).toBe(true);
    expect(result.tasks.get("t-06")!.is_critical).toBe(true);
    expect(result.tasks.get("t-10")!.is_critical).toBe(true);

    // Parallel overlapped tasks have real positive float
    expect(result.tasks.get("t-03")!.total_float).toBe(1);
    expect(result.tasks.get("t-03")!.is_critical).toBe(false);
    expect(result.tasks.get("t-07")!.total_float).toBe(2);
    expect(result.tasks.get("t-07")!.is_critical).toBe(false);
  });
});
