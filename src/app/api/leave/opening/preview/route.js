import { NextResponse } from "next/server";
import { withApi, ok } from "@/lib/api/handler";
import { requireUserOrThrow } from "@/lib/auth";
import { errors } from "@/lib/errors";
import { MAX_BYTES } from "@/features/leave-balance/lib/opening-sheet";
import { leaveOpeningBulkService } from "@/features/leave-balance/services/leaveOpeningBulkService";

const TOO_BIG = { success: false, message: "The file is larger than 2 MB.", code: "PAYLOAD_TOO_LARGE" };
const OVERHEAD = 64 * 1024; // multipart boundaries and the other fields

// Reads an uploaded .xlsx and answers what would happen if it were saved. Writes nothing and keeps nothing: the file is read in memory.
export const POST = withApi(async (request) => {
  const actor = await requireUserOrThrow();
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BYTES + OVERHEAD) return NextResponse.json(TOO_BIG, { status: 413 });
  const form = await request.formData();
  const file = form.get("file");
  if (!file || typeof file === "string" || typeof file.arrayBuffer !== "function") throw errors.validation("Choose an Excel file (.xlsx).");
  if (file.size > MAX_BYTES) return NextResponse.json(TOO_BIG, { status: 413 });
  return ok(await leaveOpeningBulkService.previewImport(actor, Buffer.from(await file.arrayBuffer())));
});
