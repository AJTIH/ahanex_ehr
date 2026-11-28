import { z } from "zod";
import { FILE_PURPOSES, GLOBAL_PURPOSE, STORAGE_DRIVERS } from "@/features/file/constants/file-constants";

// Shape checks only, and nothing Node-specific, so the browser form can use the same rules (UX only — the server
// re-validates, and also refuses folders inside public/ or src/). Business rules live in fileSettingsService.

const HOST = /^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/;

const hasDotDot = (value) => value.split(/[\\/]+/).includes("..");

const purposeField = z
  .string()
  .trim()
  .refine((value) => value === GLOBAL_PURPOSE || value in FILE_PURPOSES, "Unknown file purpose.")
  .default(GLOBAL_PURPOSE);

export const saveActionsSchema = z.object({
  purpose: purposeField,
  view: z.boolean(),
  download: z.boolean(),
  delete: z.boolean(),
});

export const locationFormSchema = z
  .object({
    driver: z.enum(STORAGE_DRIVERS, { message: "Choose where files are stored." }),
    sftpHost: z.string().trim().max(253).optional().default(""),
    sftpPort: z.coerce.number().int().min(1, "Port must be 1–65535.").max(65535, "Port must be 1–65535.").optional().default(22),
    sftpBaseDir: z.string().trim().max(300).optional().default(""),
    localDir: z.string().trim().max(300).optional().default(""),
  })
  .superRefine((value, ctx) => {
    const issue = (field, message) => ctx.addIssue({ code: "custom", path: [field], message });
    if (value.driver === "sftp") {
      if (!value.sftpHost) issue("sftpHost", "Enter the storage server's host name or IP address.");
      else if (!HOST.test(value.sftpHost)) issue("sftpHost", "Use letters, numbers, dots and dashes only.");
      if (!value.sftpBaseDir) issue("sftpBaseDir", "Enter the folder on the storage server.");
      else if (!value.sftpBaseDir.startsWith("/") || value.sftpBaseDir.includes("\0") || value.sftpBaseDir.includes("\\") || hasDotDot(value.sftpBaseDir)) {
        issue("sftpBaseDir", "Use an absolute folder path such as /data/chams, without '..'.");
      }
    } else {
      if (!value.localDir) issue("localDir", "Enter the folder on this server.");
      else if (value.localDir.includes("\0") || hasDotDot(value.localDir)) issue("localDir", "Use a folder path without '..'.");
    }
  });
