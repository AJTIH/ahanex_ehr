import { isIP } from "node:net";

export const UNKNOWN_IP = "unknown";

export function trustedProxiesFromEnv(env = process.env) {
  return (env.TRUSTED_PROXY_IPS ?? "").split(",").map((value) => value.trim()).filter(Boolean);
}

// Next.js fills X-Forwarded-For from the socket only when the client sent none, so a client can
// forge it (and the app cannot see the socket itself). The header is therefore believed ONLY when
// TRUST_PROXY=true - the deployment contract being that the app is reachable solely through a
// reverse proxy that sets/appends it. With a trusted proxy the right-most address that is not itself
// a known proxy (TRUSTED_PROXY_IPS, e.g. a CDN) is the client; anything the client forged sits to its left.
// Without that contract the IP is "unknown" and per-IP rate limiting is skipped (see rate-limit.js).
export function getClientIp(headers, { trustProxy = process.env.TRUST_PROXY === "true", trustedProxies = trustedProxiesFromEnv() } = {}) {
  if (!trustProxy) return UNKNOWN_IP;
  const hops = (headers.get("x-forwarded-for") ?? "").split(",").map((value) => value.trim()).filter(Boolean);
  if (hops.length === 0 || hops.some((hop) => !isIP(hop))) return UNKNOWN_IP;

  const skip = new Set(trustedProxies);
  for (let i = hops.length - 1; i >= 0; i -= 1) {
    if (!skip.has(hops[i])) return hops[i];
  }
  return hops[0];
}
