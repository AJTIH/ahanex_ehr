import "server-only";
import { createLocalDriver } from "@/lib/storage/local-driver";
import { createSftpDriver } from "@/lib/storage/sftp-driver";

// Where encrypted file bytes live. A driver offers: put(key, readable), getStream(key), remove(key), health().
//   sftp  — a separate storage server reached with SFTP (production)
//   local — a folder on this machine outside the web root (development and automated tests ONLY; refused in
//            production unless ALLOW_INSECURE_TEST_BACKENDS=1, which only the e2e suite sets)

export function getStorageDriver(env = process.env) {
  const kind = (env.STORAGE_DRIVER || "sftp").toLowerCase();
  if (kind === "local") {
    if (env.NODE_ENV === "production" && env.ALLOW_INSECURE_TEST_BACKENDS !== "1") {
      throw new Error("STORAGE_DRIVER=local is not allowed in production. Use sftp (a separate storage server).");
    }
    return createLocalDriver({ dir: env.STORAGE_DIR });
  }
  if (kind === "sftp") return createSftpDriver({ env });
  throw new Error(`Unknown STORAGE_DRIVER "${kind}". Use sftp (or local for development).`);
}
