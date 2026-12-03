import { z } from "zod";
import { CHART_SECTIONS } from "../constants/chart-sections.js";

const blank = (v) => v === undefined || v === null || String(v).trim() === "";

function fieldSchema(f) {
  switch (f.type) {
    case "integer":
    case "decimal": {
      const decimals = f.decimals ?? 0;
      const base = z
        .number({ error: `Enter ${f.label.toLowerCase()} as a number.` })
        .min(f.min ?? -Infinity, `${f.label} must be at least ${f.min}.`)
        .max(f.max ?? Infinity, `${f.label} cannot be above ${f.max}.`)
        .refine((v) => decimals > 0 || Number.isInteger(v), `${f.label} must be a whole number.`)
        .refine((v) => Math.abs(v * 10 ** decimals - Math.round(v * 10 ** decimals)) < 1e-9, `${f.label} can have ${decimals} decimal place${decimals === 1 ? "" : "s"} at most.`);
      const typed = z.preprocess((v) => (blank(v) ? null : typeof v === "string" ? Number(v.trim()) : v), f.required ? base : base.nullable());
      return f.required ? typed : typed;
    }
    case "boolean":
      return z.boolean().optional().default(false);
    case "select": {
      const values = f.options.map((o) => o.value);
      const e = z.enum(values, { error: `Choose ${f.label.toLowerCase()}.` });
      return f.required ? e : z.preprocess((v) => (blank(v) ? null : v), e.nullable());
    }
    case "date": {
      const d = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, `Enter ${f.label.toLowerCase()}.`);
      return f.required ? d : z.preprocess((v) => (blank(v) ? null : v), d.nullable());
    }
    default: {
      const max = f.maxLength ?? 250;
      const t = z.string().trim().max(max, `Keep it within ${max} characters.`);
      return f.required ? t.min(1, `Enter ${f.label.toLowerCase()}.`) : z.preprocess((v) => (blank(v) ? null : v), t.nullable());
    }
  }
}

// The schema of one section's entry, built from the section's fields. A timed section also takes the date and the time of the entry (blank = now).
export function buildEntrySchema(section) {
  const shape = Object.fromEntries(section.fields.map((f) => [f.name, fieldSchema(f)]));
  if (section.timed) {
    shape.recordedDate = z.preprocess((v) => (blank(v) ? null : v), z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date.").nullable());
    shape.recordedTime = z.preprocess((v) => (blank(v) ? null : v), z.string().trim().regex(/^\d{2}:\d{2}$/, "Enter the time.").nullable());
  }
  return z.object(shape).superRefine((d, ctx) => {
    if (section.requireOne && section.requireOne.every((name) => d[name] === null || d[name] === undefined)) {
      ctx.addIssue({ code: "custom", path: [section.requireOne[0]], message: "Enter at least one value." });
    }
    if (section.timed && (d.recordedDate === null) !== (d.recordedTime === null)) {
      ctx.addIssue({ code: "custom", path: [d.recordedDate === null ? "recordedDate" : "recordedTime"], message: "Enter both the date and the time, or neither (now)." });
    }
    if (section.key === "intakeOutput" && d.direction && d.kind) {
      // An intake kind cannot be an output and the other way round ("Other" fits both).
      const intake = ["ORAL", "IV", "TUBE_FEED", "BLOOD"];
      const output = ["URINE", "DRAIN", "VOMIT", "STOOL"];
      if ((d.direction === "IN" && output.includes(d.kind)) || (d.direction === "OUT" && intake.includes(d.kind))) ctx.addIssue({ code: "custom", path: ["kind"], message: "This does not match the direction." });
    }
  });
}

export const entrySchemas = Object.fromEntries(Object.entries(CHART_SECTIONS).map(([key, section]) => [key, buildEntrySchema(section)]));

export const closeSchema = z.object({ note: z.preprocess((v) => (blank(v) ? null : v), z.string().trim().max(250, "Keep it within 250 characters.").nullable()) });
