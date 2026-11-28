import "server-only";
import { randomUUID } from "node:crypto";
import os from "node:os";
import { getRequestContext } from "@/lib/auth/request-context";
import { describeClient } from "@/lib/security/view-context";
import * as viewRepository from "@/features/document/repositories/documentViewRepository";

// One record and one watermark per open of a document file. Called by the file engine INSIDE the transaction that
// issues the open link, so there is never a link without a trail. The same UUID is printed on the page, stored here and
// written into the audit summary: a leaked screenshot or print can be traced back to exactly one view.

const cut = (value, max) => String(value ?? "").slice(0, max);
const IST = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "medium", hour12: false });

export const documentViewService = {
  // Returns { viewUuid, lines } — five short lines for the viewer to repeat across the page.
  async record(actor, file, conn, now = new Date()) {
    const { ip, userAgent } = await getRequestContext();
    const client = describeClient({ ip, userAgent });
    const roles = (await viewRepository.findRoleNames(actor.id, conn)).join(", ");
    const viewUuid = randomUUID();
    await viewRepository.insertView(
      {
        viewUuid,
        fileId: Number(file.id),
        userId: actor.id,
        sessionId: actor.sessionId,
        roleNames: cut(roles, 200),
        ip: client.ip,
        location: client.location,
        device: client.device,
        userAgent: cut(userAgent, 255),
      },
      conn,
    );
    const lines = [
      `View ${viewUuid}`,
      cut(`${actor.displayName}${roles ? ` · ${roles}` : ""}`, 100),
      `${IST.format(now)} IST`,
      cut(`IP ${client.ip} · ${client.location}`, 100),
      cut(`${client.device} · ${os.hostname()}`, 100),
    ];
    return { viewUuid, lines };
  },
};
