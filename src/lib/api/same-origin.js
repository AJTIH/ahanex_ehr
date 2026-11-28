import { errors } from "@/lib/errors";

// Defence in depth for state-changing route handlers and Server Actions (cookies are SameSite=Lax already): when the
// browser says which site a request came from, it must be this one. Requests without those headers (scripts, tests,
// native clients) pass — they still need a valid session cookie. Accepts anything with `headers.get` (a Request, or
// `{ headers: await headers() }` inside a Server Action). Behind a proxy that rewrites Host, X-Forwarded-Host and the
// APP_URL host are accepted too.
export function assertSameOrigin(request, appUrl = process.env.APP_URL) {
  const get = (name) => request.headers.get(name);
  const site = get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") throw errors.forbidden("Cross-site requests are not allowed.");

  const origin = get("origin");
  if (!origin) return;
  let originHost;
  try {
    originHost = new URL(origin).host;
  } catch {
    throw errors.forbidden("Cross-site requests are not allowed.");
  }
  const allowed = new Set([get("host"), get("x-forwarded-host")].filter(Boolean));
  try {
    if (appUrl) allowed.add(new URL(appUrl).host);
  } catch {
    // a malformed APP_URL simply adds nothing
  }
  if (allowed.size > 0 && !allowed.has(originHost)) throw errors.forbidden("Cross-site requests are not allowed.");
}
