import "server-only";
import { headers } from "next/headers";
import { getClientIp } from "@/lib/security/client-ip";

// Client address for audit rows and rate limits, plus the user agent. The IP is "unknown" unless
// TRUST_PROXY=true (see lib/security/client-ip.js), because X-Forwarded-For is client-forgeable.
export async function getRequestContext() {
  const h = await headers();
  return {
    ip: getClientIp(h).slice(0, 45),
    userAgent: (h.get("user-agent") || "").slice(0, 255),
  };
}
