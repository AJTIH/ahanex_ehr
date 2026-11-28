import { NextResponse } from "next/server";
import { withApi } from "@/lib/api/handler";
import { requireUserOrThrow } from "@/lib/auth";
import { leaveOpeningBulkService } from "@/features/leave-balance/services/leaveOpeningBulkService";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

// The Excel template of the chosen department(s) for the opening balances. The right (campus-wide HR.LEAVE.ADJUST) is checked by the service.
export const GET = withApi(async (request) => {
  const actor = await requireUserOrThrow();
  const params = request.nextUrl.searchParams;
  const { fileName, buffer } = await leaveOpeningBulkService.templateFor(actor, {
    organizationId: params.get("organizationId"),
    departmentId: params.get("departmentId"),
    includeChildren: params.get("includeChildren") !== "0",
  });
  return new NextResponse(buffer, {
    headers: {
      "Content-Type": XLSX,
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
});
