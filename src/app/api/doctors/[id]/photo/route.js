import { NextResponse } from "next/server";
import { withApi } from "@/lib/api/handler";
import { requireUserOrThrow } from "@/lib/auth";
import { errors } from "@/lib/errors";
import { doctorService } from "@/features/doctor/services/doctorService";

// Serves a doctor photo only after the session and the service's own right + campus check (CLINIC.DOCTOR.VIEW, or VISIT.ADD for the
// doctor card on the register form). The stored file is never addressable directly.
export const GET = withApi(async (_request, { params }) => {
  const actor = await requireUserOrThrow();
  const { id } = await params;

  const photo = await doctorService.readPhoto(actor, id);
  if (!photo) throw errors.notFound("No photo.");

  return new NextResponse(photo.bytes, {
    headers: {
      "Content-Type": photo.mime,
      "Content-Disposition": "inline",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-cache",
    },
  });
});
