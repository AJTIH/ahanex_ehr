import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
const { sendWhatsapp, whatsappConfigured, mockWhatsapp, WhatsappError } = await import("@/lib/whatsapp/whatsapp-sender");

describe("sendWhatsapp", () => {
  it("is not configured by default, so nothing can leave the server", async () => {
    await expect(sendWhatsapp({ mobile: "9876543210", text: "hi" }, { env: {} })).rejects.toBeInstanceOf(WhatsappError);
    await expect(sendWhatsapp({ mobile: "9876543210", text: "hi" }, { env: { WHATSAPP_DRIVER: "none" } })).rejects.toThrow(/not configured/);
    expect(whatsappConfigured({})).toBe(false);
  });

  it("the mock driver keeps the message and appends it to the mock file", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "chams-wa-"));
    const file = path.join(dir, "wa.jsonl");
    await sendWhatsapp({ mobile: "9876543210", text: "Number: DOC-1" }, { env: { WHATSAPP_DRIVER: "mock", WHATSAPP_MOCK_FILE: file, NODE_ENV: "test" } });
    expect(mockWhatsapp.last("9876543210")).toEqual({ mobile: "9876543210", text: "Number: DOC-1" });
    expect(JSON.parse((await fs.readFile(file, "utf8")).trim())).toEqual({ mobile: "9876543210", text: "Number: DOC-1" });
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("the mock driver is refused in production unless explicitly allowed", async () => {
    const env = { WHATSAPP_DRIVER: "mock", NODE_ENV: "production" };
    await expect(sendWhatsapp({ mobile: "9876543210", text: "x" }, { env })).rejects.toThrow(/not allowed in production/);
    expect(whatsappConfigured(env)).toBe(false);
    expect(whatsappConfigured({ ...env, ALLOW_INSECURE_TEST_BACKENDS: "1" })).toBe(true);
  });

  it("an unknown driver is an error, never a silent success", async () => {
    await expect(sendWhatsapp({ mobile: "1", text: "x" }, { env: { WHATSAPP_DRIVER: "acme" } })).rejects.toThrow(/Unknown WHATSAPP_DRIVER/);
  });
});
