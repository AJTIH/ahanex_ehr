import "server-only";
import { requirePermission } from "@/lib/auth/authorization";
import { requireDocUnlocked } from "@/lib/auth/doc-gate";
import { enforceRateLimit } from "@/lib/auth/rate-limit";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { sendMail } from "@/lib/mail/mailer";
import { sendWhatsapp, whatsappConfigured } from "@/lib/whatsapp/whatsapp-sender";
import { auditService } from "@/services/auditService";
import * as shareRepository from "@/features/document/repositories/documentShareRepository";
import { documentAccessService } from "@/features/document/services/documentAccessService";
import { shareSchema, shareSearchSchema } from "@/features/document/validations/document-access-validation";

// Tell another user about a document by e-mail or WhatsApp. The message holds the document number, its title and a link
// to its page — never the file. The recipient is always a user of the system, and the address / number is the one on
// THEIR record, so nothing can be sent to an outsider. They must still sign in, unlock Documents and pass every check
// (permission, rights, grant, secure-file code) to open it; the message only says where to look.

const RIGHT_OF = { EMAIL: "sendEmail", WHATSAPP: "sendWhatsapp" };
const campusWide = (actor, code) => actor.permissions.get(Number(actor.activeCampusId))?.has(code) ?? false;

async function canOpen(recipientId, campusId, isSecure) {
  if (!(await shareRepository.holdsCampusWide({ userId: recipientId, campusId, code: "DOC.DOCUMENT.VIEW" }))) return false;
  return !isSecure || shareRepository.holdsCampusWide({ userId: recipientId, campusId, code: "DOC.DOCUMENT.SECURE" });
}

async function loadDocument(actor, documentId) {
  const document = await shareRepository.findDocument(documentId);
  if (!document || Number(document.campus_id) !== Number(actor.activeCampusId)) throw errors.notFound("Document not found.");
  // Whoever cannot open a secure document cannot send it around either.
  if (Number(document.is_secure) && !campusWide(actor, "DOC.DOCUMENT.SECURE")) throw errors.forbidden("You need the secure-document right for this document.");
  return document;
}

async function gate(actor, channel) {
  requireDocUnlocked(actor);
  await requirePermission(actor, "DOC.DOCUMENT.VIEW");
  await documentAccessService.assertFileRight(actor, RIGHT_OF[channel]);
}

export const documentShareService = {
  // Which channels this user may use right now: the right is held AND (for WhatsApp) the gateway is configured.
  async channelsFor(actor) {
    const out = [];
    for (const channel of ["EMAIL", "WHATSAPP"]) {
      try {
        await documentAccessService.assertFileRight(actor, RIGHT_OF[channel]);
        if (channel === "EMAIL" || whatsappConfigured()) out.push(channel);
      } catch {
        // not held: not offered
      }
    }
    return out;
  },

  // Users who could open this document and have an address / number for the channel. Bounded (20).
  async recipients(actor, input) {
    const { documentId, channel, q } = shareSearchSchema.parse(input);
    await gate(actor, channel);
    const document = await loadDocument(actor, documentId);
    const found = await shareRepository.searchUsers({ campusId: actor.activeCampusId, q, excludeUserId: actor.id });
    const out = [];
    for (const user of found) {
      const reachable = channel === "EMAIL" ? Boolean(Number(user.has_email)) : Boolean(Number(user.has_mobile));
      if (reachable && (await canOpen(Number(user.id), actor.activeCampusId, Number(document.is_secure)))) {
        out.push({ id: Number(user.id), name: user.display_name, username: user.username });
      }
    }
    return out;
  },

  async send(actor, input) {
    const { documentId, recipientUserId, channel } = shareSchema.parse(input);
    await gate(actor, channel);
    const { ip } = await getRequestContext();
    await enforceRateLimit("DOC_SHARE", String(actor.id), { ip });
    const document = await loadDocument(actor, documentId);

    const recipient = await shareRepository.findRecipient({ userId: recipientUserId, campusId: actor.activeCampusId });
    if (!recipient || !(await canOpen(Number(recipient.id), actor.activeCampusId, Number(document.is_secure)))) {
      throw errors.validation("That user cannot open this document, so it was not sent.");
    }
    const address = channel === "EMAIL" ? recipient.email : recipient.mobile;
    if (!address) throw errors.validation(`That user has no ${channel === "EMAIL" ? "e-mail address" : "mobile number"} on record.`);
    if (channel === "WHATSAPP" && !whatsappConfigured()) throw errors.validation("WhatsApp sending is not set up yet. Ask an administrator.");

    const link = `${process.env.APP_URL}/doc/documents/${Number(document.id)}`;
    const text = [
      `${actor.displayName} shared a document with you in Ahanex.`,
      "",
      `Number: ${document.document_no}`,
      `Title: ${document.title}`,
      "",
      `Open it: ${link}`,
      "Sign in, then enter your one-time code to unlock Documents.",
    ].join("\n");

    let delivered = false;
    try {
      delivered = channel === "EMAIL" ? await sendMail({ to: address, subject: `Document shared: ${document.document_no}`, text }) : (await sendWhatsapp({ mobile: address, text }), true);
    } catch (error) {
      logger.error("Document share not delivered", { channel, reason: error?.message });
    }

    await withTransaction(async (conn) => {
      await shareRepository.insertShare({ documentId: Number(document.id), sentBy: actor.id, recipientUserId: Number(recipient.id), channel, status: delivered ? "SENT" : "FAILED" }, conn);
      await auditService.record(
        {
          actorUserId: actor.id,
          campusId: actor.activeCampusId,
          eventType: delivered ? "DOC_SHARED" : "DOC_SHARE_FAILED",
          entityType: "documents",
          entityId: Number(document.id),
          summary: `Link to document ${document.document_no} ${delivered ? "sent" : "could not be sent"} by ${channel} to user ${Number(recipient.id)}`,
          ipAddress: ip,
        },
        conn,
      );
    });
    // Never pass provider text on: it can name internal hosts or accounts.
    if (!delivered) throw new AppError("The message could not be sent right now. Try again later.", { code: "SHARE_FAILED", status: 502 });
    return { ok: true };
  },
};
