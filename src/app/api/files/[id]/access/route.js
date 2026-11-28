import { assertSameOrigin } from "@/lib/api/same-origin";
import { ok, withApi } from "@/lib/api/handler";
import { requireUserOrThrow } from "@/lib/auth/authorization";
import { errors } from "@/lib/errors";
import { fileService } from "@/features/file/services/fileService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Asks for permission to read one file. The answer is a link that works once, for 60 seconds, for this session —
// there is never a standing URL to a file.
export const POST = withApi(async (request, { params }) => {
  assertSameOrigin(request);
  const actor = await requireUserOrThrow();
  const { id } = await params;
  if (!/^\d+$/.test(id)) throw errors.notFound("File not found.");
  const mode = request.nextUrl.searchParams.get("mode") === "view" ? "view" : "download";
  const access = await fileService.requestAccess(actor, id, { mode });
  return ok({
    url: `/api/files/download/${access.token}`,
    name: access.name,
    mime: access.mime,
    size: access.size,
    viewOnly: access.viewOnly,
    canPrint: access.canPrint,
    watermark: access.watermark,
    expiresInSeconds: 60,
  });
});
