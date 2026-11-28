import { NextResponse } from "next/server";
import { toErrorResponse } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { assertSameOrigin } from "@/lib/api/same-origin";

// Wraps a route handler so every failure leaves as the standard error shape
// ({ success:false, message, code }) with the right HTTP status. Unexpected errors are logged
// in full server-side and returned as a generic 500.
export function withApi(handler) {
  return async function wrapped(request, context) {
    try {
      // Reads are safe; every state-changing method must come from our own origin (or have none).
      if (!["GET", "HEAD", "OPTIONS"].includes(request.method)) assertSameOrigin(request);
      return await handler(request, context);
    } catch (error) {
      const { status, body, retryAfter } = toErrorResponse(error, (err) =>
        logger.error("Unhandled API error", { error: err, path: request.nextUrl?.pathname }),
      );
      const headers = retryAfter ? { "Retry-After": String(retryAfter) } : undefined;
      return NextResponse.json(body, { status, headers });
    }
  };
}

export function ok(data, status = 200) {
  return NextResponse.json({ success: true, data }, { status });
}
