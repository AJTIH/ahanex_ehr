import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { Transform } from "node:stream";

// Envelope encryption for stored files (AES-256-GCM).
//
//  - Every file gets its own random 256-bit data key. The data key is wrapped (encrypted) with the master key
//    (FILE_ENCRYPTION_KEY) and the wrapped value is kept in the database; the file's bytes are encrypted with
//    the data key and written to the storage server. Whoever reaches only the storage server sees ciphertext.
//  - The file is cut into CHUNK_SIZE chunks, each sealed with its own GCM tag, so a download can be decrypted
//    as a stream and no byte is released before its tag is verified. The chunk number and a "final chunk" flag
//    are authenticated data, so reordering, dropping or truncating chunks is detected.
//  - Master keys are named (FILE_ENCRYPTION_KEY_ID). Old keys stay readable through FILE_ENCRYPTION_OLD_KEYS
//    (JSON {"k0":"<base64>"}), so a key can be rotated without re-encrypting every file.
//
// Losing the master key makes every stored file unreadable — back it up off the server.

export const CHUNK_SIZE = 64 * 1024;
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const NONCE_BYTES = 8;

function decodeKey(value, label) {
  const key = Buffer.from(String(value ?? ""), "base64");
  if (key.length !== KEY_BYTES) {
    throw new Error(`${label} must be a base64-encoded 32-byte key (generate with: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))").`);
  }
  return key;
}

export function loadKeyring(env = process.env) {
  const currentId = (env.FILE_ENCRYPTION_KEY_ID || "k1").trim();
  const keys = new Map();
  if (env.FILE_ENCRYPTION_OLD_KEYS) {
    const old = JSON.parse(env.FILE_ENCRYPTION_OLD_KEYS);
    for (const [id, value] of Object.entries(old)) keys.set(id, decodeKey(value, `FILE_ENCRYPTION_OLD_KEYS.${id}`));
  }
  keys.set(currentId, decodeKey(env.FILE_ENCRYPTION_KEY, "FILE_ENCRYPTION_KEY"));
  return { currentId, keys };
}

function wrapDataKey(dataKey, keyring) {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", keyring.keys.get(keyring.currentId), iv);
  cipher.setAAD(Buffer.from(keyring.currentId));
  const sealed = Buffer.concat([cipher.update(dataKey), cipher.final()]);
  return `${keyring.currentId}:${Buffer.concat([iv, cipher.getAuthTag(), sealed]).toString("base64")}`;
}

function unwrapDataKey(wrapped, keyring) {
  const separator = String(wrapped).indexOf(":");
  const keyId = wrapped.slice(0, separator);
  const masterKey = keyring.keys.get(keyId);
  if (separator < 1 || !masterKey) throw new Error("The file's encryption key is not available.");
  const raw = Buffer.from(wrapped.slice(separator + 1), "base64");
  const decipher = createDecipheriv("aes-256-gcm", masterKey, raw.subarray(0, IV_BYTES));
  decipher.setAAD(Buffer.from(keyId));
  decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  return Buffer.concat([decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]);
}

// 8-byte per-file nonce + 4-byte chunk counter = the GCM IV. The counter is also authenticated, with the final flag.
function chunkParams(nonce, index, isFinal) {
  const counter = Buffer.alloc(4);
  counter.writeUInt32BE(index);
  return { iv: Buffer.concat([nonce, counter]), aad: Buffer.concat([counter, Buffer.from([isFinal ? 1 : 0])]) };
}

function sealChunk(dataKey, nonce, index, isFinal, plain) {
  const { iv, aad } = chunkParams(nonce, index, isFinal);
  const cipher = createCipheriv("aes-256-gcm", dataKey, iv);
  cipher.setAAD(aad);
  const sealed = Buffer.concat([cipher.update(plain), cipher.final()]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(sealed.length);
  return Buffer.concat([length, sealed, cipher.getAuthTag()]);
}

function openChunk(dataKey, nonce, index, isFinal, sealed, tag) {
  const { iv, aad } = chunkParams(nonce, index, isFinal);
  const decipher = createDecipheriv("aes-256-gcm", dataKey, iv);
  decipher.setAAD(aad);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(sealed), decipher.final()]);
}

// Returns { wrappedKey, nonce (base64), stream } — save wrappedKey + nonce with the file's metadata.
// Pipe the plaintext into `stream`; read ciphertext out of it.
export function createEncryptor(keyring = loadKeyring()) {
  const dataKey = randomBytes(KEY_BYTES);
  const nonce = randomBytes(NONCE_BYTES);
  let pending = Buffer.alloc(0);
  let index = 0;

  const stream = new Transform({
    transform(chunk, _encoding, callback) {
      pending = Buffer.concat([pending, chunk]);
      // Only emit a chunk while MORE bytes remain behind it, so the last chunk can be flagged final at flush.
      while (pending.length > CHUNK_SIZE) {
        this.push(sealChunk(dataKey, nonce, index++, false, pending.subarray(0, CHUNK_SIZE)));
        pending = pending.subarray(CHUNK_SIZE);
      }
      callback();
    },
    flush(callback) {
      this.push(sealChunk(dataKey, nonce, index++, true, pending)); // may be empty: every stream ends with a final chunk
      callback();
    },
  });

  return { wrappedKey: wrapDataKey(dataKey, keyring), nonce: nonce.toString("base64"), stream };
}

// Throws (as a stream error) the moment any chunk fails its tag check, is out of order, or the file is cut short.
export function createDecryptor({ wrappedKey, nonce }, keyring = loadKeyring()) {
  const dataKey = unwrapDataKey(wrappedKey, keyring);
  const nonceBytes = Buffer.from(nonce, "base64");
  let buffer = Buffer.alloc(0);
  let index = 0;
  let held = null; // the newest complete chunk, kept until we know whether it is the final one

  const release = (chunk, isFinal, stream) => {
    stream.push(openChunk(dataKey, nonceBytes, chunk.index, isFinal, chunk.sealed, chunk.tag));
  };

  return new Transform({
    transform(data, _encoding, callback) {
      try {
        buffer = Buffer.concat([buffer, data]);
        for (;;) {
          if (buffer.length < 4) break;
          const length = buffer.readUInt32BE(0);
          if (length > CHUNK_SIZE) throw new Error("The stored file is corrupt.");
          if (buffer.length < 4 + length + TAG_BYTES) break;
          const next = {
            index: index++,
            sealed: buffer.subarray(4, 4 + length),
            tag: buffer.subarray(4 + length, 4 + length + TAG_BYTES),
          };
          buffer = buffer.subarray(4 + length + TAG_BYTES);
          if (held) release(held, false, this); // a later chunk exists, so the held one was not final
          held = next;
        }
        callback();
      } catch (error) {
        callback(error);
      }
    },
    flush(callback) {
      try {
        if (buffer.length !== 0 || !held) throw new Error("The stored file is incomplete.");
        release(held, true, this);
        callback();
      } catch (error) {
        callback(error);
      }
    },
  });
}
