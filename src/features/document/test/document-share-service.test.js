import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/lib/auth/rate-limit", () => ({ enforceRateLimit: vi.fn(), clearRateLimit: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/lib/mail/mailer", () => ({ sendMail: vi.fn(async () => true) }));
vi.mock("@/lib/whatsapp/whatsapp-sender", () => ({ sendWhatsapp: vi.fn(async () => {}), whatsappConfigured: vi.fn(() => true) }));
vi.mock("@/features/document/services/documentAccessService", () => ({ documentAccessService: { assertFileRight: vi.fn(async () => {}) } }));
vi.mock("@/features/document/repositories/documentShareRepository", () => ({
  findDocument: vi.fn(),
  findRecipient: vi.fn(),
  holdsCampusWide: vi.fn(),
  searchUsers: vi.fn(),
  insertShare: vi.fn(async () => 1),
}));

const repo = await import("@/features/document/repositories/documentShareRepository");
const { sendMail } = await import("@/lib/mail/mailer");
const { sendWhatsapp, whatsappConfigured } = await import("@/lib/whatsapp/whatsapp-sender");
const { enforceRateLimit } = await import("@/lib/auth/rate-limit");
const { auditService } = await import("@/services/auditService");
const { documentAccessService } = await import("@/features/document/services/documentAccessService");
const { documentShareService } = await import("@/features/document/services/documentShareService");

const sender = makeActor({ id: 4, permissions: ["DOC.DOCUMENT.VIEW", "DOC.DOCUMENT.SECURE"] });
sender.displayName = "Asha";
const doc = { id: 5, campus_id: 1, is_secure: 0, document_no: "DOC-2026-000005", title: "Fire NOC" };
const meera = { id: 9, username: "meera", display_name: "Meera", email: "meera@example.test", mobile: "9876543210" };
const input = { documentId: 5, recipientUserId: 9, channel: "EMAIL" };

beforeEach(() => {
  vi.clearAllMocks();
  process.env.APP_URL = "https://medinex.test";
  repo.findDocument.mockResolvedValue(doc);
  repo.findRecipient.mockResolvedValue(meera);
  repo.holdsCampusWide.mockResolvedValue(true);
  sendMail.mockResolvedValue(true);
  whatsappConfigured.mockReturnValue(true);
  documentAccessService.assertFileRight.mockResolvedValue();
});

describe("send", () => {
  it("mails the link, number and title to the address on the recipients own record, and audits it without the address", async () => {
    await expect(documentShareService.send(sender, input)).resolves.toEqual({ ok: true });
    const mail = sendMail.mock.calls[0][0];
    expect(mail.to).toBe("meera@example.test");
    expect(mail.text).toContain("DOC-2026-000005");
    expect(mail.text).toContain("Fire NOC");
    expect(mail.text).toContain("https://medinex.test/doc/documents/5");
    expect(repo.insertShare).toHaveBeenCalledWith({ documentId: 5, sentBy: 4, recipientUserId: 9, channel: "EMAIL", status: "SENT" }, TX);
    const audit = auditService.record.mock.calls[0][0];
    expect(audit.eventType).toBe("DOC_SHARED");
    expect(JSON.stringify(audit)).not.toContain("meera@example.test");
  });

  it("never attaches or names a file", async () => {
    await documentShareService.send(sender, input);
    const mail = sendMail.mock.calls[0][0];
    expect(Object.keys(mail).sort()).toEqual(["subject", "text", "to"]);
    expect(mail.text).not.toMatch(/\.pdf|attachment|attached/i);
  });

  it("the address comes from the record: an address in the input is ignored", async () => {
    await documentShareService.send(sender, { ...input, to: "attacker@evil.test", email: "attacker@evil.test" });
    expect(sendMail.mock.calls[0][0].to).toBe("meera@example.test");
  });

  it("is refused without the send right, when locked, and without the document right", async () => {
    documentAccessService.assertFileRight.mockRejectedValueOnce(Object.assign(new Error("no"), { status: 403 }));
    await expect(documentShareService.send(sender, input)).rejects.toMatchObject({ status: 403 });
    await expect(documentShareService.send(makeActor({ id: 4, permissions: ["DOC.DOCUMENT.VIEW"], docUnlocked: false }), input)).rejects.toMatchObject({ code: "DOC_LOCKED" });
    await expect(documentShareService.send(makeActor({ id: 5, permissions: [] }), input)).rejects.toMatchObject({ status: 403 });
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("is refused for a recipient who cannot open the document, and for one who is not in the campus", async () => {
    repo.holdsCampusWide.mockResolvedValue(false);
    await expect(documentShareService.send(sender, input)).rejects.toMatchObject({ status: 400 });
    repo.findRecipient.mockResolvedValue(null);
    await expect(documentShareService.send(sender, input)).rejects.toMatchObject({ status: 400 });
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("a secure document needs the secure right on both sides", async () => {
    repo.findDocument.mockResolvedValue({ ...doc, is_secure: 1 });
    await expect(documentShareService.send(makeActor({ id: 4, permissions: ["DOC.DOCUMENT.VIEW"] }), input)).rejects.toMatchObject({ status: 403 });
    repo.holdsCampusWide.mockImplementation(async ({ code }) => code === "DOC.DOCUMENT.VIEW");
    await expect(documentShareService.send(sender, input)).rejects.toMatchObject({ status: 400 });
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("a document of another campus is not found", async () => {
    repo.findDocument.mockResolvedValue({ ...doc, campus_id: 2 });
    await expect(documentShareService.send(sender, input)).rejects.toMatchObject({ status: 404 });
  });

  it("a recipient without an address on record is refused clearly", async () => {
    repo.findRecipient.mockResolvedValue({ ...meera, email: null });
    await expect(documentShareService.send(sender, input)).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/no e-mail address/) });
  });

  it("a mail failure is recorded as FAILED, audited, and reported without provider text", async () => {
    sendMail.mockResolvedValue(false);
    await expect(documentShareService.send(sender, input)).rejects.toMatchObject({ code: "SHARE_FAILED", status: 502 });
    expect(repo.insertShare).toHaveBeenCalledWith(expect.objectContaining({ status: "FAILED" }), TX);
    expect(auditService.record.mock.calls[0][0].eventType).toBe("DOC_SHARE_FAILED");
  });

  it("is rate limited per sender", async () => {
    await documentShareService.send(sender, input);
    expect(enforceRateLimit).toHaveBeenCalledWith("DOC_SHARE", "4", { ip: "10.0.0.9" });
    enforceRateLimit.mockRejectedValueOnce(Object.assign(new Error("slow down"), { status: 429 }));
    await expect(documentShareService.send(sender, input)).rejects.toMatchObject({ status: 429 });
  });

  it("WhatsApp: uses the mobile number on record and the right for WhatsApp", async () => {
    await documentShareService.send(sender, { ...input, channel: "WHATSAPP" });
    expect(documentAccessService.assertFileRight).toHaveBeenCalledWith(sender, "sendWhatsapp");
    expect(sendWhatsapp).toHaveBeenCalledWith({ mobile: "9876543210", text: expect.stringContaining("DOC-2026-000005") });
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("WhatsApp: refused with a clear message while the gateway is not configured, and nothing is recorded as sent", async () => {
    whatsappConfigured.mockReturnValue(false);
    await expect(documentShareService.send(sender, { ...input, channel: "WHATSAPP" })).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/not set up/) });
    expect(sendWhatsapp).not.toHaveBeenCalled();
    expect(repo.insertShare).not.toHaveBeenCalled();
  });

  it("WhatsApp: a gateway error is FAILED and its text is not passed on", async () => {
    sendWhatsapp.mockRejectedValueOnce(new Error("401 from https://internal-gateway/acct-77"));
    const error = await documentShareService.send(sender, { ...input, channel: "WHATSAPP" }).catch((e) => e);
    expect(error.code).toBe("SHARE_FAILED");
    expect(error.message).not.toMatch(/internal-gateway|acct-77/);
  });
});

describe("recipients and channels", () => {
  it("lists only people who can open the document and have the address for the channel", async () => {
    repo.searchUsers.mockResolvedValue([
      { id: 9, username: "meera", display_name: "Meera", has_email: 1, has_mobile: 1 },
      { id: 10, username: "noemail", display_name: "No Mail", has_email: 0, has_mobile: 1 },
      { id: 11, username: "norights", display_name: "No Rights", has_email: 1, has_mobile: 1 },
    ]);
    repo.holdsCampusWide.mockImplementation(async ({ userId }) => userId !== 11);
    expect(await documentShareService.recipients(sender, { documentId: 5, channel: "EMAIL", q: "m" })).toEqual([{ id: 9, name: "Meera", username: "meera" }]);
  });

  it("offers WhatsApp only when the right is held and the gateway is configured", async () => {
    expect(await documentShareService.channelsFor(sender)).toEqual(["EMAIL", "WHATSAPP"]);
    whatsappConfigured.mockReturnValue(false);
    expect(await documentShareService.channelsFor(sender)).toEqual(["EMAIL"]);
    documentAccessService.assertFileRight.mockRejectedValue(new Error("no"));
    expect(await documentShareService.channelsFor(sender)).toEqual([]);
  });
});
