import "server-only";
import path from "node:path";
import { Readable } from "node:stream";
import { requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { errors } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { getStorageDriver } from "@/lib/storage/storage-driver";
import { newStorageKey } from "@/lib/storage/storage-keys";
import { auditService } from "@/services/auditService";
import {
  FILE_ACTIONS,
  FILE_AUDIT_SETTINGS,
  FILE_PURPOSES,
  GLOBAL_PURPOSE,
  SETTING_KEYS,
} from "@/features/file/constants/file-constants";
import * as fileRepository from "@/features/file/repositories/fileRepository";
import * as settingsRepository from "@/features/file/repositories/fileSettingsRepository";
import { locationFormSchema, saveActionsSchema } from "@/features/file/validations/file-settings-validation";

// Administrator options for the file engine (table file_settings), merged with .env:
//   - actions (view / download / delete): purpose row -> global "*" row -> default ON. A module can later add its
//     own row for its purpose; nothing else has to change.
//   - storage location: database value -> .env value -> default. SECRETS ARE NEVER STORED OR RETURNED HERE: the SFTP
//     password, the host-key pin and the encryption key come from .env only, and callers only learn whether they are set.
// The engine reads these through resolve()/getDriver(); a short in-memory cache keeps that cheap, and every save
// clears it (one application process on-premises).

// A folder on THIS machine must never be inside the application's web-served or source folders.
function insideProtectedFolder(value) {
  const resolved = path.resolve(value);
  return ["public", "src"].some((folder) => {
    const root = path.resolve(folder);
    return resolved === root || resolved.startsWith(root + path.sep);
  });
}

const locationSchema = locationFormSchema.superRefine((value, ctx) => {
  if (value.driver === "local" && value.localDir && insideProtectedFolder(value.localDir)) {
    ctx.addIssue({ code: "custom", path: ["localDir"], message: "That folder is inside the application (public or src). Choose a folder outside it." });
  }
});

const CACHE_MS = 5000;
const PROBE = Buffer.from("chams-storage-check");
const LOCATION_FIELDS = ["driver", "sftpHost", "sftpPort", "sftpBaseDir", "localDir"];
const ENV_FOR = { driver: "STORAGE_DRIVER", sftpHost: "SFTP_HOST", sftpPort: "SFTP_PORT", sftpBaseDir: "SFTP_BASE_DIR", localDir: "STORAGE_DIR" };
const DEFAULTS = { driver: "sftp", sftpHost: "", sftpPort: "22", sftpBaseDir: "", localDir: "storage" };

// Held on globalThis (like the DB pool): Next.js can bundle server actions and route handlers separately, and each
// bundle must see the SAME cache, or a save in one would stay invisible to the other for a few seconds.
const shared = (globalThis.__chamsFileSettings ??= { cache: null });
const invalidate = () => {
  shared.cache = null;
};

async function loadRows() {
  if (shared.cache && Date.now() - shared.cache.at < CACHE_MS) return shared.cache.rows;
  const rows = await settingsRepository.listSettings();
  shared.cache = { at: Date.now(), rows };
  return rows;
}

const valueOf = (rows, key, purpose) => rows.find((r) => r.setting_key === key && r.purpose === purpose)?.setting_value;

// purpose row -> global row -> on
function actionAllowed(rows, action, purpose) {
  const key = SETTING_KEYS[action];
  const specific = purpose && purpose !== GLOBAL_PURPOSE ? valueOf(rows, key, purpose) : undefined;
  const value = specific ?? valueOf(rows, key, GLOBAL_PURPOSE);
  return value === undefined ? true : value === "1";
}

function effectiveLocation(rows, env) {
  const location = {};
  const source = {};
  for (const field of LOCATION_FIELDS) {
    const fromDb = valueOf(rows, SETTING_KEYS[field], GLOBAL_PURPOSE);
    const fromEnv = env[ENV_FOR[field]];
    location[field] = fromDb ?? (fromEnv ? String(fromEnv) : DEFAULTS[field]);
    source[field] = fromDb !== undefined ? "database" : fromEnv ? ".env" : "default";
  }
  return { location, source };
}

// .env with the database's non-secret location values laid over it. This is what the storage drivers are built from.
function mergedEnv(rows, env) {
  const { location } = effectiveLocation(rows, env);
  const merged = { ...env };
  for (const field of LOCATION_FIELDS) merged[ENV_FOR[field]] = location[field];
  return merged;
}

const secretsStatus = (env) => ({
  sftpPassword: Boolean(env.SFTP_PASSWORD),
  sftpHostKeyPin: Boolean(env.SFTP_HOST_FINGERPRINT),
  encryptionKey: Boolean(env.FILE_ENCRYPTION_KEY),
  tokenSecret: Boolean(env.FILE_TOKEN_SECRET && env.FILE_TOKEN_SECRET.length >= 32),
});

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record(
    { actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "file_settings", eventType: FILE_AUDIT_SETTINGS, ...entry },
    conn,
  );
}

function assertDriverAllowed(driver, env) {
  if (driver === "local" && env.NODE_ENV === "production" && env.ALLOW_INSECURE_TEST_BACKENDS !== "1") {
    throw errors.validation("A local folder is not allowed in production. Use the SFTP storage server.");
  }
}

export const fileSettingsService = {
  // ---- for the file engine (no actor: called inside upload / access / delete, which already authorized) ----

  // { view, download, delete } for a purpose.
  async actionsFor(purpose = GLOBAL_PURPOSE) {
    const rows = await loadRows();
    return Object.fromEntries(FILE_ACTIONS.map((action) => [action, actionAllowed(rows, action, purpose)]));
  },

  async assertAllowed(purpose, action, message) {
    if (!(await this.actionsFor(purpose))[action]) throw errors.forbidden(message);
  },

  // The storage driver for the current location settings.
  async getDriver(env = process.env) {
    return getStorageDriver(mergedEnv(await loadRows(), env));
  },

  // ---- for the Settings -> File storage page ----

  async get(actor, env = process.env) {
    await requirePermission(actor, "FILE.MANAGE");
    const rows = await loadRows();
    const { location, source } = effectiveLocation(rows, env);
    const overrides = rows
      .filter((r) => r.purpose !== GLOBAL_PURPOSE && r.setting_key.endsWith(".enabled"))
      .map((r) => ({ purpose: r.purpose, key: r.setting_key, value: r.setting_value === "1" }));
    return {
      actions: await this.actionsFor(GLOBAL_PURPOSE),
      overrides,
      location,
      source,
      secrets: secretsStatus(env),
      activeFiles: await fileRepository.countActiveFiles(),
      localAllowed: !(env.NODE_ENV === "production" && env.ALLOW_INSECURE_TEST_BACKENDS !== "1"),
    };
  },

  // Allow / block viewing, downloading and deleting — for everyone (purpose "*") or for one module's purpose.
  async saveActions(actor, input) {
    const data = saveActionsSchema.parse(input);
    await requirePermission(actor, "FILE.MANAGE");
    const rows = await settingsRepository.listSettings();
    const before = Object.fromEntries(FILE_ACTIONS.map((action) => [action, actionAllowed(rows, action, data.purpose)]));
    const after = Object.fromEntries(FILE_ACTIONS.map((action) => [action, data[action]]));
    const changed = FILE_ACTIONS.filter((action) => before[action] !== after[action]);
    if (changed.length === 0) return { changed: [] };

    await withTransaction(async (conn) => {
      for (const action of changed) {
        await settingsRepository.upsertSetting({ key: SETTING_KEYS[action], purpose: data.purpose, value: after[action] ? "1" : "0", updatedBy: actor.id }, conn);
      }
      await audit(actor, conn, {
        summary: `File options changed for ${data.purpose === GLOBAL_PURPOSE ? "all modules" : data.purpose}: ${changed.map((a) => `${a} ${after[a] ? "on" : "off"}`).join(", ")}`,
        oldValues: Object.fromEntries(changed.map((a) => [a, before[a]])),
        newValues: Object.fromEntries(changed.map((a) => [a, after[a]])),
      });
    });
    invalidate();
    return { changed };
  },

  // Saves where files are stored. Refused while files exist (their bytes live at the old location).
  async saveLocation(actor, input, env = process.env) {
    const data = locationSchema.parse(input);
    await requirePermission(actor, "FILE.MANAGE");
    assertDriverAllowed(data.driver, env);

    const rows = await settingsRepository.listSettings();
    const { location: current } = effectiveLocation(rows, env);
    const next = { driver: data.driver, sftpHost: data.sftpHost, sftpPort: String(data.sftpPort), sftpBaseDir: data.sftpBaseDir, localDir: data.localDir };
    const relevant = data.driver === "sftp" ? ["driver", "sftpHost", "sftpPort", "sftpBaseDir"] : ["driver", "localDir"];
    const changed = LOCATION_FIELDS.filter((field) => (relevant.includes(field) || field === "driver") && String(current[field]) !== String(next[field]));
    if (changed.length === 0) return { changed: [] };

    const files = await fileRepository.countActiveFiles();
    if (files > 0) {
      throw errors.conflict(
        `${files} stored file${files === 1 ? " is" : "s are"} at the current location. Delete ${files === 1 ? "it" : "them"} before changing the location, otherwise ${files === 1 ? "it" : "they"} could no longer be opened.`,
      );
    }

    await withTransaction(async (conn) => {
      for (const field of relevant) {
        await settingsRepository.upsertSetting({ key: SETTING_KEYS[field], purpose: GLOBAL_PURPOSE, value: next[field], updatedBy: actor.id }, conn);
      }
      await audit(actor, conn, {
        summary: `File storage location changed (${changed.join(", ")})`,
        oldValues: Object.fromEntries(changed.map((f) => [f, current[f]])),
        newValues: Object.fromEntries(changed.map((f) => [f, next[f]])),
      });
    });
    invalidate();
    return { changed };
  },

  // Real round trip against UNSAVED values: write a tiny object, read it back, delete it. Reports ok / a safe reason only.
  async testLocation(actor, input, env = process.env) {
    const data = locationSchema.parse(input);
    await requirePermission(actor, "FILE.MANAGE");
    assertDriverAllowed(data.driver, env);
    const secrets = secretsStatus(env);
    if (data.driver === "sftp") {
      if (!secrets.sftpPassword) return { ok: false, reason: "The SFTP password is not set in .env (SFTP_PASSWORD)." };
      if (!secrets.sftpHostKeyPin) return { ok: false, reason: "The host-key pin is not set in .env (SFTP_HOST_FINGERPRINT)." };
    }
    const candidate = { ...env, STORAGE_DRIVER: data.driver, SFTP_HOST: data.sftpHost, SFTP_PORT: String(data.sftpPort), SFTP_BASE_DIR: data.sftpBaseDir, STORAGE_DIR: data.localDir };
    const key = newStorageKey();
    let driver;
    try {
      driver = getStorageDriver(candidate);
      await driver.put(key, Readable.from([PROBE]));
      const chunks = [];
      for await (const chunk of await driver.getStream(key)) chunks.push(chunk);
      if (!Buffer.concat(chunks).equals(PROBE)) return { ok: false, reason: "The test file came back different from what was written." };
      return { ok: true };
    } catch (error) {
      logger.warn("Storage location test failed", { error });
      return { ok: false, reason: "Could not write to that location. Check the host, folder and the credentials and host-key pin in .env." };
    } finally {
      if (driver) await driver.remove(key).catch(() => {});
    }
  },

  invalidateCache: invalidate,
  knownPurposes: () => Object.keys(FILE_PURPOSES),
};
