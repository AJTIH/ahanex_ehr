import "server-only";
import { isIP } from "node:net";
import geoip from "geoip-lite";

// What the watermark says about where a view came from. Everything here is advisory (a leak trail, not proof):
//  - ip comes from getRequestContext(): "unknown" unless TRUST_PROXY=true, so a forged X-Forwarded-For never shows.
//  - location is looked up in an offline database (no request leaves the server); a private / unknown address is
//    "Internal network" / "Unknown location".
//  - device is read from the user agent header, which the client controls: treat it as a hint.

const MAX = { location: 120, device: 160 };

function isPrivate(ip) {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  const lower = ip.toLowerCase();
  return lower === "::1" || lower.startsWith("fc") || lower.startsWith("fd") || lower.startsWith("fe80");
}

export function describeDevice(userAgent = "") {
  const ua = String(userAgent);
  if (!ua) return "Unknown device";
  const browser =
    /Edg\//.test(ua) ? "Edge" : /OPR\/|Opera/.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /iPhone|iPad|iPod/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS X|Macintosh/.test(ua) ? "macOS" : /Linux|X11/.test(ua) ? "Linux" : "unknown OS";
  return `${browser} on ${os}`.slice(0, MAX.device);
}

export function describeClient({ ip, userAgent }, { lookup = (address) => geoip.lookup(address) } = {}) {
  const address = typeof ip === "string" && isIP(ip) ? ip : "unknown";
  let location = "Unknown location";
  if (address === "unknown") location = "Unknown location";
  else if (isPrivate(address)) location = "Internal network";
  else {
    try {
      const found = lookup(address);
      const parts = [found?.city, found?.region, found?.country].filter(Boolean);
      if (parts.length) location = parts.join(", ");
    } catch {
      // a lookup problem must never stop a file from opening
    }
  }
  return { ip: address, location: location.slice(0, MAX.location), device: describeDevice(userAgent) };
}
