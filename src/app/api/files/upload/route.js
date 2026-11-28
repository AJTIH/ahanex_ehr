import { assertSameOrigin } from "@/lib/api/same-origin";
import { ok, withApi } from "@/lib/api/handler";
import { requireUserOrThrow } from "@/lib/auth/authorization";
import { fileService } from "@/features/file/services/fileService";

// Streams a multipart upload through the file engine. Not behind proxy.js (see the matcher there) so the body is
// never buffered in memory; authentication happens here against the DB session.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = withApi(async (request) => {
  assertSameOrigin(request);
  const actor = await requireUserOrThrow();
  const purpose = request.nextUrl.searchParams.get("purpose");
  const requestedSensitivity = request.nextUrl.searchParams.get("sensitivity");
  const file = await fileService.upload(actor, request, { purpose, requestedSensitivity });
  return ok(file, 201);
});
