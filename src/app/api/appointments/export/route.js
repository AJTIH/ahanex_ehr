import { NextResponse } from "next/server";
import { withApi } from "@/lib/api/handler";
import { requireUserOrThrow } from "@/lib/auth";
import { visitService } from "@/features/visit/services/visitService";
import { buildAppointmentWorkbook } from "@/features/visit/lib/appointment-list-xlsx";
import { buildAppointmentPdf } from "@/features/visit/lib/appointment-list-pdf";

const TYPES = { xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", pdf: "application/pdf" };

// GET /api/appointments/export?format=pdf|xlsx&date=YYYY-MM-DD&speciality=&doctor=&session=&status=all|vacant|booked
// The token list of one day as a file. The visit service checks the session and the booking right, includes patient names only for someone who may
// view patients, and audits the download; a URL never grants anything.
export const GET = withApi(async (request) => {
  const actor = await requireUserOrThrow();
  const params = request.nextUrl.searchParams;
  const list = await visitService.appointmentList(actor, {
    visitDate: params.get("date") ?? "",
    format: params.get("format") ?? "",
    speciality: params.get("speciality"),
    doctorId: params.get("doctor"),
    sessionId: params.get("session"),
    status: params.get("status") || "all",
  });

  const day = list.visitDate.split("-").reverse().join("/");
  const model = {
    title: `Token list - ${day}`,
    subtitle: `Generated ${new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(new Date())}${list.showPatients ? "" : " - patient details not shown"}`,
    rows: list.rows,
  };
  const buffer = list.format === "pdf" ? await buildAppointmentPdf(model) : await buildAppointmentWorkbook(model);

  return new NextResponse(buffer, {
    headers: {
      "Content-Type": TYPES[list.format],
      "Content-Disposition": `attachment; filename="token-list-${list.visitDate}.${list.format}"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
});
