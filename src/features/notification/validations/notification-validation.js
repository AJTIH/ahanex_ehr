import { z } from "zod";

// The notification engine's input rules (milestone M3b, first table built in AW4). Pure: used by notificationService and its tests.

export const TITLE_MAX = 150;
export const BODY_MAX = 500;
export const HREF_MAX = 300;
export const BELL_LIMIT = 20; // the bell shows the newest 20

// A link a notification may carry: an internal, relative path ("/hr/employees/55/profile"). Never another site
// ("https://…", "//host"), never a backslash trick ("/\host"), never a scheme ("javascript:"), never control characters.
export function isInternalHref(href) {
  if (typeof href !== "string" || href.length === 0 || href.length > HREF_MAX) return false;
  if (!href.startsWith("/") || href.startsWith("//") || href.startsWith("/\\")) return false;
  if (/[\u0000-\u001f\u007f\\]/.test(href)) return false;
  return !/^\/[^/?#]*:/.test(href); // "/javascript:…" style
}

const clip = (max) => z.preprocess((v) => (typeof v === "string" ? v.trim().slice(0, max) : v), z.string());

// One notification for one person. `title` / `body` are cut to the column sizes (an event never fails over a long name);
// a bad link is refused (it is the caller's bug, not the user's).
export const notifySchema = z.object({
  campusId: z.coerce.number().int().positive(),
  userId: z.coerce.number().int().positive(),
  kind: z.string().trim().regex(/^[A-Z][A-Z0-9_]{1,39}$/, "A notification kind is UPPER_SNAKE_CASE, at most 40 characters."),
  title: clip(TITLE_MAX).pipe(z.string().min(1, "A notification needs a title.")),
  body: z.preprocess((v) => (typeof v === "string" ? v.trim().slice(0, BODY_MAX) || null : null), z.string().nullable()),
  href: z.preprocess((v) => (v === undefined || v === "" ? null : v), z.string().nullable()).refine((v) => v === null || isInternalHref(v), "A notification link must be an internal relative path."),
  source: z
    .object({ module: z.string().trim().min(1).max(30), id: z.coerce.number().int().positive() })
    .nullable()
    .optional()
    .transform((v) => v ?? null),
  email: z.boolean().optional().default(false),
});

// The id of one notification to mark read.
export const notificationIdSchema = z.coerce.number({ message: "Choose a notification." }).int().positive("Choose a notification.");
