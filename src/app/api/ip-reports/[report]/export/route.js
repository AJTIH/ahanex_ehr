import { NextResponse } from "next/server";
import { withApi } from "@/lib/api/handler";
import { requireUserOrThrow } from "@/lib/auth";
import { errors } from "@/lib/errors";
import { ipReportService } from "@/features/ip-report/services/ipReportService";

// Downloads an IP report as CSV for the date range in the query string. The service checks the session, the view right AND the export right, limits the
// range, and audits the download. Nothing is cached: it is private clinic data.
export const GET = withApi(async (request, { params }) => {
  const actor = await requireUserOrThrow();
  const { report } = await params;
  const url = new URL(request.url);
  let file;
  try {
    file = await ipReportService.exportCsv(actor, report, { from: url.searchParams.get("from") || undefined, to: url.searchParams.get("to") || undefined });
  } catch (error) {
    if (error?.code === "REPORT_NOT_FOUND") throw errors.notFound("Report not found.");
    throw error;
  }
  return new NextResponse(file.body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${file.filename}"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
});
