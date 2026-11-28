import "server-only";
import { createReadStream, createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { assertStorageKey } from "@/lib/storage/storage-keys";

// Development / test driver: a folder on this machine, outside the web root (STORAGE_DIR, default "storage").
export function createLocalDriver({ dir } = {}) {
  const root = path.resolve(dir || "storage", "files");
  const locate = (key) => path.join(root, ...assertStorageKey(key).split("/"));

  return {
    name: "local",

    async put(key, readable) {
      const target = locate(key);
      await fs.mkdir(path.dirname(target), { recursive: true });
      const partial = `${target}.part`;
      try {
        await pipeline(readable, createWriteStream(partial, { flags: "wx" }));
        await fs.rename(partial, target);
      } catch (error) {
        await fs.rm(partial, { force: true });
        throw error;
      }
    },

    getStream(key) {
      return createReadStream(locate(key));
    },

    async remove(key) {
      await fs.rm(locate(key), { force: true });
    },

    async health() {
      try {
        await fs.mkdir(root, { recursive: true });
        await fs.access(root);
        return { ok: true };
      } catch {
        return { ok: false, reason: "The local storage folder is not writable." };
      }
    },
  };
}
