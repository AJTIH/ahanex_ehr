import { describe, expect, it } from "vitest";
import { createProjectSchema, createRecurringJobSchema, createTaskSchema, createTeamSchema } from "../validations/task-validation";

const validTask = { title: "Replace UPS batteries", projectId: "it-support", assigneeId: "", source: "DEPARTMENT", priority: "MEDIUM", start: "", due: "", estimateHours: "", description: "" };

describe("createTaskSchema", () => {
  it("accepts a task with only the required fields", () => {
    expect(createTaskSchema.safeParse(validTask).success).toBe(true);
  });

  it("requires a name and a project", () => {
    const result = createTaskSchema.safeParse({ ...validTask, title: "  ", projectId: "" });
    expect(result.success).toBe(false);
    const fields = result.error.issues.map((i) => i.path[0]);
    expect(fields).toEqual(expect.arrayContaining(["title", "projectId"]));
  });

  it("rejects a due date before the start date", () => {
    const result = createTaskSchema.safeParse({ ...validTask, start: "2026-11-20", due: "2026-11-10" });
    expect(result.success).toBe(false);
    expect(result.error.issues[0].path).toEqual(["due"]);
  });

  it("rejects an unknown priority and a bad estimate", () => {
    expect(createTaskSchema.safeParse({ ...validTask, priority: "URGENT" }).success).toBe(false);
    expect(createTaskSchema.safeParse({ ...validTask, estimateHours: "two" }).success).toBe(false);
    expect(createTaskSchema.safeParse({ ...validTask, estimateHours: "1.5" }).success).toBe(true);
  });
});

describe("createProjectSchema", () => {
  const valid = { name: "NABH 2027", department: "Nursing", ownerId: "p2", kind: "ACCREDITATION", start: "", due: "", description: "" };

  it("accepts a valid project and rejects a missing owner", () => {
    expect(createProjectSchema.safeParse(valid).success).toBe(true);
    expect(createProjectSchema.safeParse({ ...valid, ownerId: "" }).success).toBe(false);
  });

  it("rejects an end date before the start date", () => {
    expect(createProjectSchema.safeParse({ ...valid, start: "2027-01-10", due: "2027-01-01" }).success).toBe(false);
  });
});

describe("createTeamSchema", () => {
  it("needs at least one member", () => {
    const base = { name: "Biomedical", department: "Biomedical", privacy: "PRIVATE" };
    expect(createTeamSchema.safeParse({ ...base, memberIds: [] }).success).toBe(false);
    expect(createTeamSchema.safeParse({ ...base, memberIds: ["p3"] }).success).toBe(true);
  });
});

describe("createRecurringJobSchema", () => {
  const valid = { name: "Generator round", type: "ROUND", department: "Maintenance", assigneeId: "p5", frequency: "DAILY", firstRun: "2026-11-11", time: "06:00", location: "", checklist: "" };

  it("accepts a valid job and rejects a bad time or frequency", () => {
    expect(createRecurringJobSchema.safeParse(valid).success).toBe(true);
    expect(createRecurringJobSchema.safeParse({ ...valid, time: "6am" }).success).toBe(false);
    expect(createRecurringJobSchema.safeParse({ ...valid, frequency: "HOURLY" }).success).toBe(false);
  });
});
