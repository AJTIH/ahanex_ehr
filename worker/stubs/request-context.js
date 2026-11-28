// Worker replacement for src/lib/auth/request-context.js (which needs next/headers).
export async function getRequestContext() {
  return { ip: "system", userAgent: "hr-worker" };
}
