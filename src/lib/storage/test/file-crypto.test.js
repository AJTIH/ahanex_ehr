import { randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { describe, expect, it } from "vitest";
import { CHUNK_SIZE, createDecryptor, createEncryptor, loadKeyring } from "@/lib/storage/file-crypto";

const key = () => randomBytes(32).toString("base64");
const env = (extra = {}) => ({ FILE_ENCRYPTION_KEY: key(), FILE_ENCRYPTION_KEY_ID: "k1", ...extra });

async function collect(stream) {
  const parts = [];
  for await (const part of stream) parts.push(part);
  return Buffer.concat(parts);
}

async function encrypt(plain, keyring) {
  const { wrappedKey, nonce, stream } = createEncryptor(keyring);
  const sealed = await collect(Readable.from([plain]).pipe(stream));
  return { wrappedKey, nonce, sealed };
}

const decrypt = (meta, sealed, keyring) => collect(Readable.from([sealed]).pipe(createDecryptor(meta, keyring)));

describe("file-crypto", () => {
  const keyring = loadKeyring(env());

  it.each([0, 1, 100, CHUNK_SIZE - 1, CHUNK_SIZE, CHUNK_SIZE + 1, CHUNK_SIZE * 3 + 17])(
    "round-trips %i bytes",
    async (size) => {
      const plain = randomBytes(size);
      const { sealed, ...meta } = await encrypt(plain, keyring);
      expect((await decrypt(meta, sealed, keyring)).equals(plain)).toBe(true);
    },
  );

  it("the ciphertext does not contain the plaintext", async () => {
    const plain = Buffer.from("PATIENT-SALARY-CONFIDENTIAL ".repeat(200));
    const { sealed } = await encrypt(plain, keyring);
    expect(sealed.includes("CONFIDENTIAL")).toBe(false);
  });

  it("encrypts the same file differently every time (fresh data key and nonce)", async () => {
    const plain = Buffer.from("same bytes");
    const a = await encrypt(plain, keyring);
    const b = await encrypt(plain, keyring);
    expect(a.sealed.equals(b.sealed)).toBe(false);
    expect(a.wrappedKey).not.toBe(b.wrappedKey);
  });

  it("decrypts when the input arrives in tiny pieces", async () => {
    const plain = randomBytes(CHUNK_SIZE * 2 + 5);
    const { sealed, ...meta } = await encrypt(plain, keyring);
    const pieces = [];
    for (let i = 0; i < sealed.length; i += 7) pieces.push(sealed.subarray(i, i + 7));
    const out = await collect(Readable.from(pieces).pipe(createDecryptor(meta, keyring)));
    expect(out.equals(plain)).toBe(true);
  });

  describe("tampering is detected", () => {
    const plain = randomBytes(CHUNK_SIZE * 2 + 100);
    let sealed;
    let meta;
    const fresh = async () => {
      const result = await encrypt(plain, keyring);
      sealed = Buffer.from(result.sealed);
      meta = { wrappedKey: result.wrappedKey, nonce: result.nonce };
    };

    it("a flipped bit in the ciphertext", async () => {
      await fresh();
      sealed[100] ^= 1;
      await expect(decrypt(meta, sealed, keyring)).rejects.toThrow();
    });

    it("a truncated file (last chunk cut off)", async () => {
      await fresh();
      const firstChunkEnd = 4 + CHUNK_SIZE + 16;
      await expect(decrypt(meta, sealed.subarray(0, firstChunkEnd), keyring)).rejects.toThrow();
    });

    it("chunks reordered", async () => {
      await fresh();
      const size = 4 + CHUNK_SIZE + 16;
      const swapped = Buffer.concat([sealed.subarray(size, size * 2), sealed.subarray(0, size), sealed.subarray(size * 2)]);
      await expect(decrypt(meta, swapped, keyring)).rejects.toThrow();
    });

    it("trailing garbage", async () => {
      await fresh();
      await expect(decrypt(meta, Buffer.concat([sealed, Buffer.from([1, 2, 3])]), keyring)).rejects.toThrow();
    });

    it("an empty file", async () => {
      await fresh();
      await expect(decrypt(meta, Buffer.alloc(0), keyring)).rejects.toThrow();
    });

    it("a different nonce", async () => {
      await fresh();
      await expect(decrypt({ ...meta, nonce: randomBytes(8).toString("base64") }, sealed, keyring)).rejects.toThrow();
    });
  });

  describe("keys", () => {
    it("a wrong master key cannot unwrap the file key", async () => {
      const { sealed, ...meta } = await encrypt(Buffer.from("x"), keyring);
      expect(() => createDecryptor(meta, loadKeyring(env()))).toThrow();
      void sealed;
    });

    it("rotation: files written with an old key still open after a new current key is set", async () => {
      const oldKey = key();
      const before = loadKeyring({ FILE_ENCRYPTION_KEY: oldKey, FILE_ENCRYPTION_KEY_ID: "k1" });
      const { sealed, ...meta } = await encrypt(Buffer.from("old file"), before);

      const after = loadKeyring({
        FILE_ENCRYPTION_KEY: key(),
        FILE_ENCRYPTION_KEY_ID: "k2",
        FILE_ENCRYPTION_OLD_KEYS: JSON.stringify({ k1: oldKey }),
      });
      expect((await decrypt(meta, sealed, after)).toString()).toBe("old file");
      expect((await encrypt(Buffer.from("new"), after)).wrappedKey.startsWith("k2:")).toBe(true);
    });

    it("a file whose key id is unknown cannot be opened", async () => {
      const { sealed, ...meta } = await encrypt(Buffer.from("x"), keyring);
      void sealed;
      const other = loadKeyring({ ...env(), FILE_ENCRYPTION_KEY_ID: "other" });
      expect(() => createDecryptor(meta, other)).toThrow(/not available/);
    });

    it("refuses a missing or wrong-size master key", () => {
      expect(() => loadKeyring({})).toThrow(/32-byte/);
      expect(() => loadKeyring({ FILE_ENCRYPTION_KEY: Buffer.alloc(16).toString("base64") })).toThrow(/32-byte/);
    });
  });

  it("works through pipeline() like the upload service uses it", async () => {
    const { stream } = createEncryptor(keyring);
    const out = [];
    await pipeline(Readable.from([Buffer.from("hello")]), stream, async (source) => {
      for await (const part of source) out.push(part);
    });
    expect(Buffer.concat(out).length).toBeGreaterThan(5);
  });
});
