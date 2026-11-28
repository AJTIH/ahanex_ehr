import "server-only";
import { appendFileSync } from "node:fs";
import { logger } from "@/lib/logger";

// WhatsApp through ONE adapter, like src/lib/sms/. The provider is the owner's choice and is not named yet, so only the
// mock driver exists: until a real driver is added here and WHATSAPP_DRIVER names it, sending reports "not configured"
// and nothing leaves the server. Messages carry a link and a title, never a file.

export class WhatsappError extends Error {
  constructor(message) {
    super(message);
    this.name = "WhatsappError";
  }
}

const mockInbox = [];
export const mockWhatsapp = {
  last: (mobile) => [...mockInbox].reverse().find((m) => !mobile || m.mobile === mobile) ?? null,
  clear: () => mockInbox.splice(0),
};

export function whatsappConfigured(env = process.env) {
  const driver = (env.WHATSAPP_DRIVER || "").toLowerCase();
  if (driver === "mock") return !(env.NODE_ENV === "production" && env.ALLOW_INSECURE_TEST_BACKENDS !== "1");
  return false; // a real provider driver is added here once the provider is chosen
}

export async function sendWhatsapp({ mobile, text }, { env = process.env } = {}) {
  const driver = (env.WHATSAPP_DRIVER || "").toLowerCase();
  if (!driver || driver === "none") throw new WhatsappError("The WhatsApp gateway is not configured.");

  if (driver === "mock") {
    if (env.NODE_ENV === "production" && env.ALLOW_INSECURE_TEST_BACKENDS !== "1") {
      throw new WhatsappError("WHATSAPP_DRIVER=mock is not allowed in production.");
    }
    const entry = { mobile, text };
    mockInbox.push(entry);
    if (env.WHATSAPP_MOCK_FILE) appendFileSync(env.WHATSAPP_MOCK_FILE, JSON.stringify(entry) + "\n");
    return;
  }

  logger.error("Unknown WHATSAPP_DRIVER", { driver });
  throw new WhatsappError(`Unknown WHATSAPP_DRIVER "${driver}".`);
}
