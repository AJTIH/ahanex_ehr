// Post-login redirect targets must be same-site relative paths; anything else (absolute URLs,
// protocol-relative "//host", backslash tricks, javascript:) falls back. Prevents open redirects.
export function safeRedirectPath(input, fallback = "/modules") {
  if (typeof input !== "string" || !input.startsWith("/") || input.startsWith("//")) return fallback;
  if (/[\\\x00-\x1f\x7f]/.test(input)) return fallback;
  try {
    const parsed = new URL(input, "http://placeholder.invalid");
    if (parsed.origin !== "http://placeholder.invalid") return fallback;
  } catch {
    return fallback;
  }
  return input;
}
