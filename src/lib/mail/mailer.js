import "server-only";
import nodemailer from "nodemailer";
import { logger } from "@/lib/logger";

let transporter;
function getTransporter() {
  if (!process.env.SMTP_HOST) return null;
  transporter ??= nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: Number(process.env.SMTP_PORT) === 465,
    requireTLS: Number(process.env.SMTP_PORT) !== 465,
    auth: process.env.SMTP_USER
      ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
      : undefined,
  });
  return transporter;
}

// True when an SMTP server is configured (SMTP_HOST set), so callers can tell "not configured" from "failed to send".
export function isMailConfigured() {
  return Boolean(process.env.SMTP_HOST);
}

// Never throws: a mail failure must not change the (deliberately generic) response to the caller. Returns true when the
// message was handed to the mail server, false when it was not (callers that must know, such as document sharing, read it).
export async function sendMail({ to, subject, text }) {
  const t = getTransporter();
  if (!t) {
    if (process.env.NODE_ENV === "production") {
      logger.error("SMTP is not configured; email not sent", { subject });
    } else {
      // Dev only: lets you complete the reset flow without an SMTP server.
      logger.info(`[DEV MAIL] to=${to} subject="${subject}"\n${text}`);
    }
    return process.env.NODE_ENV !== "production"; // development without SMTP: logged, counts as delivered
  }
  try {
    await t.sendMail({ from: process.env.MAIL_FROM, to, subject, text });
    return true;
  } catch (error) {
    logger.error("Email send failed", { error, subject });
    return false;
  }
}
