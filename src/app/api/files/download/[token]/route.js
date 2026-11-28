import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { withApi } from "@/lib/api/handler";
import { requireUserOrThrow } from "@/lib/auth/authorization";
import { fileService } from "@/features/file/services/fileService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Redeems a one-time token and streams the DECRYPTED file. The storage server is never exposed to the browser:
// bytes come from it, are decrypted here, and leave through this response only.
export const GET = withApi(async (_request, { params }) => {
  const actor = await requireUserOrThrow();
  const { token } = await params;
  const file = await fileService.openDownload(actor, token);

  const inline = file.mode === "view";
  const safeName = encodeURIComponent(file.name);
  return new NextResponse(Readable.toWeb(file.stream), {
    status: 200,
    headers: {
      // Declared from the type verified at upload — and never sniffed into something executable.
      "Content-Type": file.mime,
      "Content-Length": String(file.size),
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${safeName}`,
      "X-Content-Type-Options": "nosniff",
      // Nothing may keep a copy: not the browser cache, not a proxy, not the back button.
      "Cache-Control": "no-store, max-age=0",
      Pragma: "no-cache",
      // The file is shown in isolation: no scripts, no framing by other sites, no outgoing requests.
      "Content-Security-Policy": "default-src 'none'; img-src 'self' data: blob:; style-src 'unsafe-inline'; sandbox",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Referrer-Policy": "no-referrer",
    },
  });
});
