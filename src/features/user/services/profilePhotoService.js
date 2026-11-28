import "server-only";
import { randomBytes } from "node:crypto";
import { hasPermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { errors } from "@/lib/errors";
import { readPhotoFile, removePhotoFile, savePhotoFile } from "@/lib/storage/profile-photos";
import * as userAdminRepository from "@/features/user/repositories/userAdminRepository";
import { auditService } from "@/services/auditService";

// Kept under Next's default 1 MB Server Action body limit; the browser downsizes before uploading.
const MAX_BYTES = 1024 * 1024;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MIME_BY_EXT = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

// The type is decided from the file's own bytes — the client-supplied name/MIME is never trusted.
function detectExtension(bytes) {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  if (bytes.length > 8 && bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return "png";
  if (bytes.length > 12 && bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP") {
    return "webp";
  }
  return null;
}

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record(
    { actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "users", entityId: actor.id, ...entry },
    conn,
  );
}

// Your own picture needs no permission (it is your own record); reading someone else's needs USER.VIEW.
export const profilePhotoService = {
  async getFileName(actor) {
    return userAdminRepository.findPhotoFileName(actor.id);
  },

  // MALE / FEMALE / null — only picks the placeholder portrait shown when there is no picture.
  async getGender(actor) {
    return userAdminRepository.findGender(actor.id);
  },

  async setOwn(actor, file) {
    if (!file || typeof file.arrayBuffer !== "function") throw errors.validation("Choose a picture to upload.");
    if (file.size > MAX_BYTES) throw errors.validation("The picture is too large. Choose one under 1 MB.");
    const bytes = Buffer.from(await file.arrayBuffer());
    const ext = detectExtension(bytes);
    if (!ext) throw errors.validation("Use a JPG, PNG or WebP picture.");

    const fileName = `${actor.id}-${randomBytes(8).toString("hex")}.${ext}`;
    const previous = await userAdminRepository.findPhotoFileName(actor.id);

    await savePhotoFile(fileName, bytes);
    try {
      await withTransaction(async (conn) => {
        await userAdminRepository.setPhotoFileName(actor.id, fileName, actor.id, conn);
        await audit(actor, conn, { eventType: "USER_PHOTO_CHANGED", summary: "Profile picture changed" });
      });
    } catch (error) {
      await removePhotoFile(fileName);
      throw error;
    }
    if (previous) await removePhotoFile(previous);
    return { fileName };
  },

  async removeOwn(actor) {
    const previous = await userAdminRepository.findPhotoFileName(actor.id);
    if (!previous) return;
    await withTransaction(async (conn) => {
      await userAdminRepository.setPhotoFileName(actor.id, null, actor.id, conn);
      await audit(actor, conn, { eventType: "USER_PHOTO_REMOVED", summary: "Profile picture removed" });
    });
    await removePhotoFile(previous);
  },

  // Returns { bytes, mime } or null when there is no picture.
  async read(actor, userId) {
    const id = Number(userId);
    if (!Number.isInteger(id)) throw errors.notFound();
    if (id !== actor.id && !hasPermission(actor, "USER.VIEW")) throw errors.forbidden();
    const fileName = await userAdminRepository.findPhotoFileName(id);
    if (!fileName) return null;
    const bytes = await readPhotoFile(fileName);
    if (!bytes) return null;
    return { bytes, mime: MIME_BY_EXT[fileName.split(".").pop()] };
  },
};
