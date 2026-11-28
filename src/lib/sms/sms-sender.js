import "server-only";
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { logger } from "@/lib/logger";

// Sends one OTP text message. Drivers:
//   sap  — the SAP Teleservices HTTP gateway (production). Account, sender, DLT template id and route come from
//          .env; the registered template text is SMS_OTP_MESSAGE with {otp} replaced by the code.
//   mock — nothing is sent; the message is kept in memory and, when SMS_MOCK_FILE is set, appended to that file as a
//          JSON line so the e2e browser tests can read the code (refused in production unless
//          ALLOW_INSECURE_TEST_BACKENDS=1, which only the e2e suite sets).
// The gateway takes everything in the query string, so the request URL contains the password: it is never logged,
// never put in an error message and never returned.

const DEFAULT_URL = "https://sapteleservices.com/SMS_API/sendsms.php";
const DEFAULT_MESSAGE = "Your Medicity App OTP code: {otp} DuHTEah22dE.Travancore Medicity .";
const TIMEOUT_MS = 10_000;

export class SmsError extends Error {
  constructor(message) {
    super(message);
    this.name = "SmsError";
  }
}

const mockInbox = (globalThis.__chamsMockSms ??= []);
export const mockSms = {
  last: (mobile) => [...mockInbox].reverse().find((m) => !mobile || m.mobile === mobile) ?? null,
  clear: () => mockInbox.splice(0),
};

export function buildOtpMessage(otp, env = process.env) {
  return (env.SMS_OTP_MESSAGE || DEFAULT_MESSAGE).replaceAll("{otp}", otp);
}

export function buildGatewayUrl({ mobile, otp }, env = process.env) {
  const url = new URL(env.SMS_API_URL || DEFAULT_URL);
  url.searchParams.set("username", env.SMS_USERNAME ?? "");
  url.searchParams.set("password", env.SMS_PASSWORD ?? "");
  url.searchParams.set("sendername", env.SMS_SENDER_NAME ?? "");
  url.searchParams.set("mobile", `${env.SMS_MOBILE_PREFIX ?? ""}${mobile}`);
  url.searchParams.set("template_id", env.SMS_TEMPLATE_ID ?? "");
  url.searchParams.set("message", buildOtpMessage(otp, env));
  url.searchParams.set("routetype", env.SMS_ROUTE_TYPE || "1");
  return url;
}

export async function sendOtpSms({ mobile, otp }, { env = process.env, fetchImpl = fetch } = {}) {
  const driver = (env.SMS_DRIVER || "sap").toLowerCase();

  if (driver === "mock") {
    if (env.NODE_ENV === "production" && env.ALLOW_INSECURE_TEST_BACKENDS !== "1") {
      throw new SmsError("SMS_DRIVER=mock is not allowed in production.");
    }
    const entry = { mobile, otp, message: buildOtpMessage(otp, env) };
    mockInbox.push(entry);
    if (env.SMS_MOCK_FILE) {
      mkdirSync(dirname(env.SMS_MOCK_FILE), { recursive: true });
      appendFileSync(env.SMS_MOCK_FILE, JSON.stringify(entry) + "\n");
    }
    return;
  }
  if (driver !== "sap") throw new SmsError(`Unknown SMS_DRIVER "${driver}". Use sap.`);

  for (const key of ["SMS_USERNAME", "SMS_PASSWORD", "SMS_SENDER_NAME", "SMS_TEMPLATE_ID"]) {
    if (!env[key]) throw new SmsError(`${key} is not set in .env.`);
  }

  let response;
  try {
    response = await fetchImpl(buildGatewayUrl({ mobile, otp }, env), { method: "GET", signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    logger.error("SMS gateway unreachable", { reason: error?.name === "TimeoutError" ? "timeout" : "network" });
    throw new SmsError("The SMS gateway could not be reached.");
  }
  if (!response.ok) {
    logger.error("SMS gateway refused the request", { status: response.status });
    throw new SmsError("The SMS gateway refused the request.");
  }
}
