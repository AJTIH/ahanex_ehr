import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));

const { logger } = await import("@/lib/logger");
const { SmsError, buildGatewayUrl, buildOtpMessage, mockSms, sendOtpSms } = await import("@/lib/sms/sms-sender");

const ENV = {
  SMS_DRIVER: "sap",
  SMS_USERNAME: "acct_user",
  SMS_PASSWORD: "s3cret-pass",
  SMS_SENDER_NAME: "SENDER",
  SMS_TEMPLATE_ID: "1407000000000000001",
  SMS_ROUTE_TYPE: "1",
};

beforeEach(() => mockSms.clear());

describe("buildOtpMessage", () => {
  it("puts the code into the registered template text", () => {
    expect(buildOtpMessage("123456", { SMS_OTP_MESSAGE: "Code {otp}. Do not share {otp}." })).toBe("Code 123456. Do not share 123456.");
  });

  it("falls back to the Medicity template", () => {
    expect(buildOtpMessage("654321", {})).toBe("Your Medicity App OTP code: 654321 DuHTEah22dE.Travancore Medicity .");
  });
});

describe("buildGatewayUrl", () => {
  it("carries every gateway parameter, URL-encoded", () => {
    const url = buildGatewayUrl({ mobile: "9876543210", otp: "123456" }, ENV);
    const q = url.searchParams;
    expect(url.origin + url.pathname).toBe("https://sapteleservices.com/SMS_API/sendsms.php");
    expect(q.get("username")).toBe("acct_user");
    expect(q.get("password")).toBe("s3cret-pass");
    expect(q.get("sendername")).toBe("SENDER");
    expect(q.get("mobile")).toBe("9876543210");
    expect(q.get("template_id")).toBe("1407000000000000001");
    expect(q.get("routetype")).toBe("1");
    expect(q.get("message")).toBe("Your Medicity App OTP code: 123456 DuHTEah22dE.Travancore Medicity .");
    expect(url.search).not.toContain(" "); // spaces are encoded
  });

  it("adds a country-code prefix only when configured", () => {
    expect(buildGatewayUrl({ mobile: "9876543210", otp: "1" }, { ...ENV, SMS_MOBILE_PREFIX: "91" }).searchParams.get("mobile")).toBe("919876543210");
  });
});

describe("sendOtpSms — sap driver", () => {
  it("calls the gateway once with a GET and a timeout signal", async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200 }));
    await sendOtpSms({ mobile: "9876543210", otp: "123456" }, { env: ENV, fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url.searchParams.get("mobile")).toBe("9876543210");
    expect(init.method).toBe("GET");
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("fails closed when an account setting is missing, without calling the gateway", async () => {
    const fetchImpl = vi.fn();
    await expect(sendOtpSms({ mobile: "9876543210", otp: "1" }, { env: { ...ENV, SMS_PASSWORD: "" }, fetchImpl })).rejects.toBeInstanceOf(SmsError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("turns a refused request into an SmsError that never contains the URL or password", async () => {
    const fetchImpl = vi.fn(async () => ({ ok: false, status: 403 }));
    const error = await sendOtpSms({ mobile: "9876543210", otp: "123456" }, { env: ENV, fetchImpl }).catch((e) => e);
    expect(error).toBeInstanceOf(SmsError);
    expect(error.message).not.toMatch(/s3cret-pass|acct_user|123456|sapteleservices/);
    expect(JSON.stringify(logger.error.mock.calls)).not.toMatch(/s3cret-pass|acct_user|123456|9876543210/);
  });

  it("turns a network failure or timeout into an SmsError without leaking details", async () => {
    const fetchImpl = vi.fn(async () => {
      throw Object.assign(new Error("connect ECONNREFUSED https://x/?password=s3cret-pass"), { name: "TimeoutError" });
    });
    const error = await sendOtpSms({ mobile: "9876543210", otp: "1" }, { env: ENV, fetchImpl }).catch((e) => e);
    expect(error).toBeInstanceOf(SmsError);
    expect(error.message).not.toMatch(/s3cret-pass/);
    expect(JSON.stringify(logger.error.mock.calls)).not.toMatch(/s3cret-pass/);
  });

  it("rejects an unknown driver", async () => {
    await expect(sendOtpSms({ mobile: "9876543210", otp: "1" }, { env: { ...ENV, SMS_DRIVER: "carrier-pigeon" } })).rejects.toBeInstanceOf(SmsError);
  });
});

describe("sendOtpSms — mock driver", () => {
  it("sends nothing and keeps the message for tests", async () => {
    const fetchImpl = vi.fn();
    await sendOtpSms({ mobile: "9876543210", otp: "111222" }, { env: { SMS_DRIVER: "mock" }, fetchImpl });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(mockSms.last("9876543210")).toMatchObject({ otp: "111222" });
    expect(mockSms.last("9000000000")).toBeNull();
  });

  it("creates the mock file's folder when it does not exist yet, then appends one JSON line per message", async () => {
    const dir = await mkdtemp(join(tmpdir(), "sms-mock-"));
    try {
      const file = join(dir, "not-yet", "nested", "mock-sms.jsonl");
      const env = { SMS_DRIVER: "mock", SMS_MOCK_FILE: file };
      await sendOtpSms({ mobile: "9876543210", otp: "111222" }, { env });
      await sendOtpSms({ mobile: "9876543211", otp: "333444" }, { env });
      const lines = (await readFile(file, "utf8")).split("\n").filter(Boolean).map((line) => JSON.parse(line));
      expect(lines).toHaveLength(2);
      expect(lines[0]).toMatchObject({ mobile: "9876543210", otp: "111222" });
      expect(lines[1]).toMatchObject({ mobile: "9876543211", otp: "333444" });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("is refused in production unless the test opt-in is set", async () => {
    await expect(sendOtpSms({ mobile: "9876543210", otp: "1" }, { env: { SMS_DRIVER: "mock", NODE_ENV: "production" } })).rejects.toBeInstanceOf(SmsError);
    await expect(
      sendOtpSms({ mobile: "9876543210", otp: "1" }, { env: { SMS_DRIVER: "mock", NODE_ENV: "production", ALLOW_INSECURE_TEST_BACKENDS: "1" } }),
    ).resolves.toBeUndefined();
  });
});
