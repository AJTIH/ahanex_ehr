import { NextResponse } from "next/server";
import { withApi } from "@/lib/api/handler";
import { requireUserOrThrow } from "@/lib/auth";
import { errors } from "@/lib/errors";
import { leaveOpeningBulkService } from "@/features/leave-balance/services/leaveOpeningBulkService";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const MAX_BODY = 2 * 1024 * 1024;

// The file of problem rows of an import (posted as JSON by the preview dialog) so HR can fix them and upload again.
export const POST = withApi(async (request) => {
  const actor = await requireUserOrThrow();
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) throw errors.validation("Too many problem rows.");
  const body = await request.json().catch(() => null);
  if (!body || !Array.isArray(body.problems)) throw errors.validation("Nothing to download.");
  const buffer = await leaveOpeningBulkService.errorFile(actor, body.problems);
  return new NextResponse(buffer, {
    headers: {
      "Content-Type": XLSX,
      "Content-Disposition": 'attachment; filename="opening-balances-problems.xlsx"',
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
});
