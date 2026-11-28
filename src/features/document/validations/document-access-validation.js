import { z } from "zod";

export const DOC_OTP_PURPOSES = ["DOC_UNLOCK", "DOC_FILE"];
export const GRANT_MODES = ["ONCE", "UNTIL"];

export const docOtpPurposeSchema = z.object({ purpose: z.enum(DOC_OTP_PURPOSES) });

// A file code is bound to one stored file; an unlock code has no file.
export const docFileOtpSchema = z
  .object({
    purpose: z.enum(DOC_OTP_PURPOSES).default("DOC_UNLOCK"),
    fileId: z.coerce.number().int().positive().nullish().transform((v) => v ?? null),
    code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code.").optional(),
  })
  .superRefine((value, ctx) => {
    if (value.purpose === "DOC_FILE" && value.fileId === null) ctx.addIssue({ code: "custom", path: ["fileId"], message: "Choose a file." });
    if (value.purpose === "DOC_UNLOCK" && value.fileId !== null) ctx.addIssue({ code: "custom", path: ["fileId"], message: "An unlock code is not tied to a file." });
  });

export const rightsSchema = z.object({
  canView: z.boolean(),
  canPrint: z.boolean(),
  canDownload: z.boolean(),
  canSendEmail: z.boolean(),
  canSendWhatsapp: z.boolean(),
});

// A grant for one user on one secure document. UNTIL needs a future end time (at most a year ahead); ONCE has none.
export const grantSchema = z
  .object({
    documentId: z.coerce.number().int().positive(),
    username: z.string().trim().min(1, "Enter the user's username.").max(100),
    mode: z.enum(GRANT_MODES, { message: "Choose one-time or until a date." }),
    expiresAt: z.string().trim().optional().default(""),
  })
  .superRefine((value, ctx) => {
    if (value.mode === "ONCE") return;
    const when = new Date(value.expiresAt);
    if (!value.expiresAt || Number.isNaN(when.getTime())) ctx.addIssue({ code: "custom", path: ["expiresAt"], message: "Choose when the access ends." });
    else if (when.getTime() <= Date.now()) ctx.addIssue({ code: "custom", path: ["expiresAt"], message: "The end time must be in the future." });
    else if (when.getTime() > Date.now() + 366 * 24 * 3600 * 1000) ctx.addIssue({ code: "custom", path: ["expiresAt"], message: "Access can last at most one year." });
  });

// Sending a document link: documentId + recipient (a user id, never an address) + channel.
export const SHARE_CHANNELS = ["EMAIL", "WHATSAPP"];
export const shareSchema = z.object({
  documentId: z.coerce.number().int().positive(),
  recipientUserId: z.coerce.number().int().positive(),
  channel: z.enum(SHARE_CHANNELS, { message: "Choose e-mail or WhatsApp." }),
});
export const shareSearchSchema = z.object({
  documentId: z.coerce.number().int().positive(),
  channel: z.enum(SHARE_CHANNELS),
  q: z.string().trim().max(60).default(""),
});
