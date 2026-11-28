import "server-only";
import fs from "node:fs/promises";

// DEVELOPMENT / TEST ONLY — this is NOT a virus scanner. It reports a file as infected only when it contains
// the standard EICAR test marker, and clean otherwise. virus-scanner.js refuses to create it in production.
const EICAR_MARKER = "EICAR-STANDARD-ANTIVIRUS-TEST-FILE";

export function createMockScanner() {
  return {
    name: "mock",
    async health() {
      return { ok: true };
    },
    async scan(filePath) {
      const bytes = await fs.readFile(filePath);
      return bytes.includes(EICAR_MARKER)
        ? { status: "INFECTED", detail: "Test virus marker found (mock scanner)." }
        : { status: "CLEAN", detail: "Not scanned by a real antivirus (mock scanner)." };
    },
  };
}
