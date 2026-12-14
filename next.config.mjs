import fs from "node:fs";
import { parseLatestRelease } from "./src/lib/app-version.js";
import { staticSecurityHeaders } from "./src/lib/security/headers.js";
import { masterRedirects } from "./src/constants/master-redirects.js";

// The version and build number shown in the app are read from Version.MD (newest release heading) when Next.js starts or
// builds, so every new release entry is picked up by the next build / restart. A missing file just hides the label.
function currentRelease() {
  try {
    return parseLatestRelease(fs.readFileSync(new URL("./Version.MD", import.meta.url), "utf8"));
  } catch {
    return null;
  }
}
const release = currentRelease();

/** @type {import('next').NextConfig} */
const nextConfig = {
  // The e2e suite builds into its own folder (NEXT_DIST_DIR=.next-e2e) so it never clobbers `next dev`.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // `next dev` blocks HMR/dev resources from any origin other than localhost; list the LAN host(s) used to open the dev server.
  allowedDevOrigins: ["192.168.22.110"],
  // Enables forbidden() / unauthorized() and app/forbidden.js, app/unauthorized.js.
  experimental: { authInterrupts: true },
  serverExternalPackages: ["@node-rs/argon2", "exceljs", "geoip-lite", "nodemailer", "pdfkit", "ssh2", "ssh2-sftp-client"],
  poweredByHeader: false,
  // Constant security headers on every response, static files included. The per-request CSP and
  // Referrer-Policy (which need the nonce) are set in src/proxy.js.
  async headers() {
    return [{ source: "/:path*", headers: staticSecurityHeaders() }];
  },
  // Pharmacy sales moved out of the Clinic module (Slice 4) and the Clinic / Inventory masters moved into Settings: old bookmarks and printed links keep working.
  async redirects() {
    return [
      ...masterRedirects(),
      { source: "/clinic/pharmacy/sales", destination: "/pharmacy/sales", permanent: true },
      { source: "/clinic/pharmacy/sales/:id", destination: "/pharmacy/sales/:id", permanent: true },
    ];
  },
  env: {
    NEXT_PUBLIC_APP_VERSION: release?.version ?? "",
    NEXT_PUBLIC_APP_BUILD: release ? String(release.build) : "",
  },
};

export default nextConfig;
