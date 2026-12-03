import { NextResponse } from "next/server";
import { withApi } from "@/lib/api/handler";
import { requirePermission, requireUserOrThrow } from "@/lib/auth";
import { campusNameOf } from "@/lib/print/campus-name";
import { patientService } from "@/features/patient/services/patientService";
import { ageSexText } from "@/features/patient/rules/patient-normalize";
import { visitService } from "@/features/visit/services/visitService";
import { buildVisitReceiptPdf } from "@/features/visit/lib/visit-receipt-pdf";

// GET /api/visits/:id/receipt[?download=1] - the receipt of one visit (fees and payments) as a PDF. The visit service checks the session, the
// View right and the campus; the patient service checks the patient right. A URL never grants anything.
export const GET = withApi(async (request, { params }) => {
  const actor = await requireUserOrThrow();
  await requirePermission(actor, "VISIT.PRINT"); // printing the receipt has its own right
  const { id } = await params;
  const visit = await visitService.get(actor, id);
  const { patient } = await patientService.get(actor, visit.patientId);

  const buffer = await buildVisitReceiptPdf({ campusName: campusNameOf(actor), visit, patient, ageSex: ageSexText(patient, new Date(), { unit: "years" }) });
  const disposition = request.nextUrl.searchParams.get("download") ? "attachment" : "inline";

  return new NextResponse(buffer, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${disposition}; filename="receipt-${visit.visitNo}.pdf"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
});
