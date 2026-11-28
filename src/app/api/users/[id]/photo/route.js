import { NextResponse } from "next/server";
import { withApi } from "@/lib/api/handler";
import { requireUserOrThrow } from "@/lib/auth";
import { errors } from "@/lib/errors";
import { profilePhotoService } from "@/features/user/services/profilePhotoService";

// Serves a profile picture only after the session and the service's own-record / USER.VIEW check.
// The stored file is never addressable directly.
export const GET = withApi(async (_request, { params }) => {
  const actor = await requireUserOrThrow({ allowMustChange: true });
  const { id } = await params;

  const photo = await profilePhotoService.read(actor, id);
  if (!photo) throw errors.notFound("No picture.");

  return new NextResponse(photo.bytes, {
    headers: {
      "Content-Type": photo.mime,
      "Content-Disposition": "inline",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-cache",
    },
  });
});
