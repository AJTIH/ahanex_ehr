import { NextResponse } from "next/server";
import { withApi } from "@/lib/api/handler";
import { requireUserOrThrow } from "@/lib/auth";
import { errors } from "@/lib/errors";
import { attendanceReportService } from "@/features/attendance/services/attendanceReportService";
import { buildSheetModel } from "@/features/attendance/rules/sheet-model";
import { buildSheetWorkbook } from "@/features/attendance/lib/sheet-xlsx";
import { buildSheetPdf } from "@/features/attendance/lib/sheet-pdf";
import { sheetFileName, sheetScopeText } from "@/features/attendance/lib/sheet-names";

const TYPES = { xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", pdf: "application/pdf" };
const idOf = (value) => {
  const n = Number.parseInt(value ?? "", 10);
  return Number.isInteger(n) && n >= 1 ? n : undefined;
};

// GET /api/attendance/sheet?format=xlsx|pdf&organization=&department=&children=0&month=YYYY-MM&q=
// The Attendance sheet of the whole selection as a file. The right (HR.ATTENDREPORT.VIEW) and its data scope are checked by the service, which also
// limits the people to the scope, caps the size and audits the download; a URL never grants anything.
export const GET = withApi(async (request) => {
  const actor = await requireUserOrThrow();
  const params = request.nextUrl.searchParams;
  const format = params.get("format");
  if (!Object.hasOwn(TYPES, format ?? "")) throw errors.validation("Choose xlsx or pdf.");

  const query = {
    organizationId: idOf(params.get("organization")),
    departmentId: idOf(params.get("department")),
    includeChildren: params.get("children") !== "0",
    q: String(params.get("q") ?? "").trim().slice(0, 60),
  };
  const data = await attendanceReportService.getSheetForExport(actor, query, params.get("month") ?? "", { format });
  const scopeText = sheetScopeText(data);
  const generatedAtText = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(new Date());
  const model = buildSheetModel(data, { scopeText, generatedAtText });
  const buffer = format === "pdf" ? await buildSheetPdf(model) : await buildSheetWorkbook(model);

  return new NextResponse(buffer, {
    headers: {
      "Content-Type": TYPES[format],
      "Content-Disposition": `attachment; filename="${sheetFileName(scopeText, data.month, format)}"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
});
