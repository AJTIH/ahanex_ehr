import { z } from "zod";
import { JOB_TYPES, PRIVACY_OPTIONS, RECURRENCE_FREQUENCIES, TASK_PRIORITIES, WORK_SOURCES } from "../constants/task-constants";

// Shape-only validation for the Task forms (business rules — assignee belongs to the department, dates within the
// project, etc. — belong in the task service when the engine exists). Used by the forms now and re-run server-side later.

const codes = (list) => list.map((item) => item.code);
const requiredText = (label, max) => z.string().trim().min(1, `${label} is required`).max(max, `${label} is too long`);
const optionalDate = z.string().refine((value) => value === "" || /^\d{4}-\d{2}-\d{2}$/.test(value), "Enter a valid date");

export const createTaskSchema = z
  .object({
    title: requiredText("Task name", 200),
    projectId: z.string().min(1, "Choose a project"),
    assigneeId: z.string(),
    source: z.enum(codes(WORK_SOURCES)),
    priority: z.enum(codes(TASK_PRIORITIES)),
    start: optionalDate,
    due: optionalDate,
    estimateHours: z.string().refine((value) => value === "" || /^\d{1,3}(\.\d)?$/.test(value), "Enter hours, e.g. 2 or 1.5"),
    description: z.string().max(4000, "Description is too long"),
  })
  .refine((data) => data.start === "" || data.due === "" || data.start <= data.due, { path: ["due"], message: "Due date cannot be before the start date" });

export const createProjectSchema = z
  .object({
    name: requiredText("Project name", 150),
    department: z.string().min(1, "Choose the owning department"),
    ownerId: z.string().min(1, "Choose an owner"),
    kind: z.enum(["PROJECT", "ACCREDITATION", "QUEUE"]),
    start: optionalDate,
    due: optionalDate,
    description: z.string().max(2000, "Description is too long"),
  })
  .refine((data) => data.start === "" || data.due === "" || data.start <= data.due, { path: ["due"], message: "End date cannot be before the start date" });

export const createTeamSchema = z.object({
  name: requiredText("Team name", 100),
  department: z.string().min(1, "Choose a department"),
  memberIds: z.array(z.string()).min(1, "Add at least one member"),
  privacy: z.enum(codes(PRIVACY_OPTIONS)),
});

export const createRecurringJobSchema = z.object({
  name: requiredText("Job name", 150),
  type: z.enum(codes(JOB_TYPES)),
  department: z.string().min(1, "Choose a department"),
  assigneeId: z.string().min(1, "Choose who does it"),
  frequency: z.enum(codes(RECURRENCE_FREQUENCIES)),
  firstRun: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the first date"),
  time: z.string().regex(/^\d{2}:\d{2}$/, "Choose a time"),
  location: z.string().max(150, "Location is too long"),
  checklist: z.string().max(2000, "Checklist is too long"),
});
