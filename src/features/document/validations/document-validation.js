import { z } from "zod";

export const MAX_FILES_PER_VERSION = 10;
export const CUSTODIAN_TYPES = ["OWNER", "SAFE_CUSTODIAN", "EXECUTION_CUSTODIAN"];
export const DOCUMENT_VIEWS = ["ALL", "EXPIRING", "EXPIRED", "DRAFT", "ARCHIVED"];

const blankToNull = (value) => (value === "" || value === undefined ? null : value);

// A calendar day as the browser's date field sends it. It must be a real date.
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date.")
  .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value, "Enter a real date.");
const optionalDay = z.preprocess(blankToNull, day.nullable());
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time.");
const id = (message) => z.coerce.number({ message }).int().positive(message);
const optionalId = (message) => z.preprocess(blankToNull, z.coerce.number({ message }).int().positive(message).nullable());

const fileIds = z
  .array(z.number().int().positive())
  .min(1, "Add at least one file.")
  .max(MAX_FILES_PER_VERSION, `A version can have at most ${MAX_FILES_PER_VERSION} files.`);

// What the user can set on a document. Rules that depend on the chosen stream and group (institution, validity dates,
// execution custodian) are checked by the service, which knows what those masters require.
const details = {
  legalEntityId: id("Choose the trust or company."),
  streamId: id("Choose a stream."),
  organizationId: optionalId("Choose an institution."),
  categoryId: id("Choose a category."),
  groupId: id("Choose a group."),
  title: z.string().trim().min(1, "Enter a title.").max(200),
  description: z.preprocess(blankToNull, z.string().trim().max(2000).nullable()),
  documentDate: day,
  documentTime: time,
  validFrom: optionalDay,
  validTo: optionalDay,
  isSecure: z.boolean(),
  ownerEmployeeId: id("Choose the document owner."),
  safeEmployeeId: optionalId("Choose an employee."),
  executionEmployeeId: optionalId("Choose an employee."),
  roomId: optionalId("Choose a room."),
};

const datesInOrder = (data, ctx) => {
  if (data.validFrom && data.validTo && data.validTo < data.validFrom) ctx.addIssue({ code: "custom", path: ["validTo"], message: "This cannot be before the valid-from date." });
};

export const createDocumentSchema = z.object({ ...details, fileIds }).superRefine(datesInOrder);
export const updateDocumentSchema = z.object(details).superRefine(datesInOrder);

export const addVersionSchema = z.object({
  versionDate: optionalDay, // blank = today
  changeNote: z.string().trim().min(1, "Say what changed in this version.").max(500),
  fileIds,
});

// The list's filters, read from the URL. A bad value is dropped, never an error.
const urlId = z.preprocess((v) => (/^\d+$/.test(String(v ?? "")) ? Number(v) : null), z.number().nullable());
export const documentFilterSchema = z.object({
  q: z.preprocess((v) => (typeof v === "string" ? v.trim().slice(0, 60) : ""), z.string()),
  view: z.preprocess((v) => (DOCUMENT_VIEWS.includes(v) ? v : "ALL"), z.enum(DOCUMENT_VIEWS)),
  entityId: urlId,
  masterId: urlId,
  groupId: urlId,
});
