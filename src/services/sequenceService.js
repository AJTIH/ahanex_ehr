import "server-only";
import * as sequenceRepository from "@/repositories/sequenceRepository";

// The one owner of document_sequences (CLAUDE.md rule 11). Always call inside withTransaction() and pass its `conn`:
// the number is only reserved when the caller's transaction commits, and a rollback gives it back (no gaps from errors).
export const sequenceService = {
  // The next plain number for a document type of this campus (year 0 = never restarts).
  async nextNumber(conn, { campusId, documentType, year = 0 }) {
    if (!conn) throw new Error("sequenceService needs the caller's transaction connection.");
    return sequenceRepository.issueNumber({ campusId, documentType, year }, conn);
  },

  // A master code: prefix + zero-padded number, e.g. DEP0001. Grows past `width` digits instead of repeating.
  async nextCode(conn, { campusId, documentType, prefix, width = 4 }) {
    const number = await this.nextNumber(conn, { campusId, documentType });
    return `${prefix}${String(number).padStart(width, "0")}`;
  },
};
