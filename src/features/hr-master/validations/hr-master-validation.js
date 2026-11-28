import { z } from "zod";

// Typed by the user: any script (Malayalam too), trimmed. The parent and the extra text are checked per master in the service.
// Trimmed and with inner runs of spaces collapsed, so "Kannan  Kara" and "Kannan Kara" are the same name.
const name = z.string().trim().transform((value) => value.replace(/\s+/g, " ")).pipe(z.string().min(1, "Enter a name.").max(150));
const parentId = z.number().int().positive().nullable().optional();
const extra = z.string().trim().max(20).nullable().optional();

export const createHrMasterSchema = z.object({ name, parentId, extra });

export const updateHrMasterSchema = z.object({ name, parentId, extra, isActive: z.boolean() });

// The schema the add / edit form uses: the shared shape plus what one list needs (a required parent, a PIN pattern).
// The service repeats these checks on the server; this only gives the user the message before the round trip.
export function hrMasterFormSchema(master, isEdit) {
  return (isEdit ? updateHrMasterSchema : createHrMasterSchema).superRefine((data, ctx) => {
    if (master.parent && !data.parentId) ctx.addIssue({ code: "custom", path: ["parentId"], message: `Choose a ${master.parent.label.toLowerCase()}.` });
    if (master.extra && data.extra && !master.extra.pattern.test(data.extra)) ctx.addIssue({ code: "custom", path: ["extra"], message: master.extra.message });
  });
}
