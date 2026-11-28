import "server-only";
import SftpClient from "ssh2-sftp-client";
import { assertStorageKey } from "@/lib/storage/storage-keys";

// Storage on a separate server over SFTP (SSH). Hardening:
//   - the server's host key is PINNED (SFTP_HOST_FINGERPRINT); a different key — someone impersonating the
//     storage server — is refused before the password is ever sent;
//   - the account should be chrooted to one folder with no shell (IT setup), and every key is validated here;
//   - uploads are written as <key>.part and renamed, so a half-written file never looks complete;
//   - each operation opens its own short connection (bounded to MAX_CONNECTIONS at once) with timeouts.
// Credentials come only from the environment and are never logged.

const MAX_CONNECTIONS = 4;
const READY_TIMEOUT_MS = 15_000;

// Accepts "SHA256:<base64>" (as printed by ssh-keygen -lf) or a hex SHA-256, and compares as hex.
export function normalizeFingerprint(value) {
  const text = String(value ?? "").trim();
  if (/^SHA256:/i.test(text)) return Buffer.from(text.slice(7), "base64").toString("hex");
  return text.replace(/:/g, "").toLowerCase();
}

export function createSftpDriver({ env = process.env, Client = SftpClient } = {}) {
  let active = 0;
  const waiting = [];

  const acquire = () =>
    new Promise((resolve) => {
      if (active < MAX_CONNECTIONS) {
        active += 1;
        resolve();
      } else {
        waiting.push(resolve);
      }
    });
  const release = () => {
    const next = waiting.shift();
    if (next) next();
    else active -= 1;
  };

  function settings() {
    const { SFTP_HOST, SFTP_PORT, SFTP_USER, SFTP_PASSWORD, SFTP_BASE_DIR, SFTP_HOST_FINGERPRINT } = env;
    if (!SFTP_HOST || !SFTP_USER || !SFTP_PASSWORD || !SFTP_BASE_DIR) {
      throw new Error("The storage server is not configured (SFTP_HOST, SFTP_USER, SFTP_PASSWORD, SFTP_BASE_DIR).");
    }
    if (!SFTP_HOST_FINGERPRINT) {
      throw new Error("SFTP_HOST_FINGERPRINT is required: the storage server's host key must be pinned.");
    }
    return {
      baseDir: SFTP_BASE_DIR.replace(/\/+$/, ""),
      connection: {
        host: SFTP_HOST,
        port: Number(SFTP_PORT || 22),
        username: SFTP_USER,
        password: SFTP_PASSWORD,
        readyTimeout: READY_TIMEOUT_MS,
        hostHash: "sha256",
        hostVerifier: (hash) => normalizeFingerprint(hash) === normalizeFingerprint(SFTP_HOST_FINGERPRINT),
      },
    };
  }

  const remotePath = (baseDir, key) => `${baseDir}/${assertStorageKey(key)}`;

  // Runs `work(client, baseDir)` on its own connection and always closes it.
  async function withClient(work) {
    const { connection, baseDir } = settings();
    await acquire();
    const client = new Client();
    try {
      await client.connect(connection);
      return await work(client, baseDir);
    } finally {
      await client.end().catch(() => {});
      release();
    }
  }

  return {
    name: "sftp",

    async put(key, readable) {
      await withClient(async (client, baseDir) => {
        const target = remotePath(baseDir, key);
        await client.mkdir(target.slice(0, target.lastIndexOf("/")), true);
        const partial = `${target}.part`;
        try {
          await client.put(readable, partial);
          await client.rename(partial, target);
        } catch (error) {
          await client.delete(partial, true).catch(() => {});
          throw error;
        }
      });
    },

    // The connection stays open until the stream ends or fails, then closes.
    async getStream(key) {
      const { connection, baseDir } = settings();
      await acquire();
      const client = new Client();
      try {
        await client.connect(connection);
        const stream = client.createReadStream(remotePath(baseDir, key));
        let closed = false;
        const close = () => {
          if (closed) return;
          closed = true;
          client.end().catch(() => {}).finally(release);
        };
        stream.once("close", close);
        stream.once("error", close);
        return stream;
      } catch (error) {
        await client.end().catch(() => {});
        release();
        throw error;
      }
    },

    async remove(key) {
      await withClient((client, baseDir) => client.delete(remotePath(baseDir, key), true));
    },

    async health() {
      try {
        await withClient((client, baseDir) => client.stat(baseDir));
        return { ok: true };
      } catch (error) {
        const reason = /not configured|required/.test(error?.message) ? error.message : "The storage server cannot be reached.";
        return { ok: false, reason };
      }
    },
  };
}
