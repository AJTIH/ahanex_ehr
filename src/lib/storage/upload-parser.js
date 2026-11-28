import "server-only";
import Busboy from "busboy";
import { randomBytes } from "node:crypto";
import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { errors } from "@/lib/errors";
import { extensionOf } from "@/lib/storage/type-detect";

// Streams a multipart/form-data upload straight to a quarantine folder on the app server, with hard limits,
// so a large or hostile upload never sits in memory. Nothing here trusts the client: the stored name is random,
// the display name is sanitised, and the type is verified later from the file's bytes.

const MAX_FIELDS = 10;
const MAX_FIELD_BYTES = 10 * 1024;
const MAX_NAME_LENGTH = 150;

// Folder for files that are not yet scanned. Outside the project and never served.
export function quarantineDir(env = process.env) {
  // The turbopackIgnore marker tells the bundler this path is a runtime location, not project source to trace.
  return path.resolve(/*turbopackIgnore: true*/ env.UPLOAD_TMP_DIR || path.join(process.env.TEMP || process.env.TMPDIR || "/tmp", "chams-quarantine"));
}

// Display-only name: no path, no control characters, bounded length.
export function sanitizeFileName(raw) {
  const base = String(raw ?? "").split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "").trim();
  const name = base.replace(/^\.+/, "");
  if (!name) return "file";
  if (name.length <= MAX_NAME_LENGTH) return name;
  const ext = extensionOf(name);
  return `${name.slice(0, MAX_NAME_LENGTH - ext.length - 1)}.${ext}`;
}

// Returns { tempPath, originalName, extension, size, fields }. The caller owns tempPath and must delete it.
export async function receiveUpload(request, { maxBytes, allowedExtensions, dir = quarantineDir() }) {
  const contentType = request.headers.get("content-type") || "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
    throw errors.validation("Send the file as a form upload.");
  }
  const declared = Number(request.headers.get("content-length"));
  // Multipart framing adds a little to the file itself; reject early only when it is clearly too large.
  if (Number.isFinite(declared) && declared > maxBytes + 64 * 1024) throw errors.validation(tooLarge(maxBytes));
  if (!request.body) throw errors.validation("No file was received.");

  await fs.mkdir(dir, { recursive: true });
  const tempPath = path.join(dir, `${randomBytes(16).toString("hex")}.part`);

  const parser = Busboy({
    headers: { "content-type": contentType },
    limits: { files: 1, fileSize: maxBytes, fields: MAX_FIELDS, fieldSize: MAX_FIELD_BYTES, parts: MAX_FIELDS + 1 },
  });

  const fields = {};
  let file = null;
  let failure = null;
  let writing = null;

  parser.on("field", (name, value) => {
    fields[name] = value;
  });
  parser.on("file", (_name, stream, info) => {
    if (file) {
      stream.resume();
      return;
    }
    const originalName = sanitizeFileName(info.filename);
    const extension = extensionOf(originalName);
    file = { originalName, extension, size: 0 };
    if (!allowedExtensions.includes(extension)) {
      failure = errors.validation(`That file type is not allowed here. Allowed: ${allowedExtensions.join(", ")}.`);
      stream.resume();
      return;
    }
    stream.on("data", (chunk) => {
      file.size += chunk.length;
    });
    stream.on("limit", () => {
      failure = errors.validation(tooLarge(maxBytes));
    });
    writing = pipeline(stream, createWriteStream(tempPath, { flags: "wx" }));
  });
  parser.on("filesLimit", () => {
    failure = errors.validation("Upload one file at a time.");
  });
  parser.on("partsLimit", () => {
    failure = errors.validation("The upload has too many parts.");
  });
  parser.on("fieldsLimit", () => {
    failure = errors.validation("The upload has too many fields.");
  });

  try {
    await pipeline(Readable.fromWeb(request.body), parser);
    if (writing) await writing;
  } catch {
    await fs.rm(tempPath, { force: true });
    throw failure ?? errors.validation("The upload could not be read. Try again.");
  }

  if (failure || !file || file.size === 0) {
    await fs.rm(tempPath, { force: true });
    throw failure ?? errors.validation("Choose a file to upload.");
  }
  return { tempPath, originalName: file.originalName, extension: file.extension, size: file.size, fields };
}

const tooLarge = (maxBytes) => `The file is too large. The limit is ${Math.floor(maxBytes / (1024 * 1024))} MB.`;
