import "server-only";
import { createDefenderScanner } from "@/lib/storage/defender-scanner";
import { createMockScanner } from "@/lib/storage/mock-scanner";

// Every upload is scanned before it is accepted. The scanner is selected by VIRUS_SCANNER:
//   defender (default) — Windows Defender's command-line scanner on the app server (production)
//   mock               — development and automated tests ONLY; refused when NODE_ENV is "production"
//                        unless ALLOW_INSECURE_TEST_BACKENDS=1 (set only by the e2e suite, whose server must
//                        run as production; NEVER set it on a real server)
//
// A scanner reports { status: "CLEAN" | "INFECTED" | "ERROR", detail }. Anything that is not an explicit
// CLEAN is a refusal: the upload service fails CLOSED and never treats "could not scan" as "clean".

export function getScanner(env = process.env) {
  const kind = (env.VIRUS_SCANNER || "defender").toLowerCase();
  if (kind === "mock") {
    if (env.NODE_ENV === "production" && env.ALLOW_INSECURE_TEST_BACKENDS !== "1") {
      throw new Error("VIRUS_SCANNER=mock is not allowed in production. Use defender.");
    }
    return createMockScanner();
  }
  if (kind === "defender") return createDefenderScanner({ path: env.DEFENDER_PATH });
  throw new Error(`Unknown VIRUS_SCANNER "${kind}". Use defender (or mock for development).`);
}
