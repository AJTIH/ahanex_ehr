import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createLocalDriver } from "@/lib/storage/local-driver";
import { createSftpDriver, normalizeFingerprint } from "@/lib/storage/sftp-driver";
import { getStorageDriver } from "@/lib/storage/storage-driver";
import { assertStorageKey, newStorageKey } from "@/lib/storage/storage-keys";

const dir = await fs.mkdtemp(path.join(os.tmpdir(), "chams-driver-test-"));
afterAll(() => fs.rm(dir, { recursive: true, force: true }));

const collect = async (stream) => {
  const parts = [];
  for await (const part of stream) parts.push(part);
  return Buffer.concat(parts);
};

describe("storage keys", () => {
  it("are random, dated and match the safe pattern", () => {
    const key = newStorageKey(new Date("2026-10-05T10:00:00Z"));
    expect(key).toMatch(/^2026\/10\/[a-f0-9]{32}\.bin$/);
    expect(newStorageKey()).not.toBe(newStorageKey());
  });

  it.each(["../../etc/passwd", "2026/10/../../x.bin", "2026/10/ABC.bin", "/2026/10/" + "a".repeat(32) + ".bin", "2026/10/" + "a".repeat(32) + ".exe", "", null])(
    "refuses %j",
    (key) => {
      expect(() => assertStorageKey(key)).toThrow(/Invalid storage key/);
    },
  );
});

describe("local driver", () => {
  const driver = createLocalDriver({ dir });

  it("stores, reads back and removes", async () => {
    const key = newStorageKey();
    await driver.put(key, Readable.from([Buffer.from("cipher bytes")]));
    expect((await collect(driver.getStream(key))).toString()).toBe("cipher bytes");
    await driver.remove(key);
    await expect(collect(driver.getStream(key))).rejects.toThrow();
  });

  it("leaves no .part file behind when the source fails", async () => {
    const key = newStorageKey();
    const failing = new Readable({ read() { this.destroy(new Error("source broke")); } });
    await expect(driver.put(key, failing)).rejects.toThrow("source broke");
    const folder = path.join(dir, "files", ...key.split("/").slice(0, 2));
    const names = await fs.readdir(folder).catch(() => []);
    expect(names.filter((n) => n.endsWith(".part"))).toEqual([]);
  });

  it("will not touch a path outside its folder", async () => {
    await expect(driver.put("../outside.bin", Readable.from(["x"]))).rejects.toThrow(/Invalid storage key/);
    expect(() => driver.getStream("../../outside.bin")).toThrow(/Invalid storage key/);
  });

  it("reports healthy", async () => {
    expect(await driver.health()).toEqual({ ok: true });
  });
});

describe("driver selection", () => {
  it("defaults to sftp", () => {
    expect(getStorageDriver({}).name).toBe("sftp");
  });

  it("allows local only outside production", () => {
    expect(getStorageDriver({ STORAGE_DRIVER: "local", NODE_ENV: "development" }).name).toBe("local");
    expect(() => getStorageDriver({ STORAGE_DRIVER: "local", NODE_ENV: "production" })).toThrow(/not allowed in production/);
  });

  it("the e2e opt-in flag is the ONLY way around the production guard", () => {
    expect(getStorageDriver({ STORAGE_DRIVER: "local", NODE_ENV: "production", ALLOW_INSECURE_TEST_BACKENDS: "1" }).name).toBe("local");
    expect(() => getStorageDriver({ STORAGE_DRIVER: "local", NODE_ENV: "production", ALLOW_INSECURE_TEST_BACKENDS: "yes" })).toThrow(/not allowed in production/);
  });

  it("rejects unknown drivers", () => {
    expect(() => getStorageDriver({ STORAGE_DRIVER: "ftp" })).toThrow(/Unknown STORAGE_DRIVER/);
  });
});

describe("sftp driver", () => {
  const ENV = {
    SFTP_HOST: "10.0.0.50",
    SFTP_PORT: "2222",
    SFTP_USER: "chams",
    SFTP_PASSWORD: "s3cret-password",
    SFTP_BASE_DIR: "/data/chams/",
    SFTP_HOST_FINGERPRINT: "SHA256:" + Buffer.from("a".repeat(32)).toString("base64").replace(/=+$/, ""),
  };

  // A fake ssh2-sftp-client that records what the driver does.
  function fakeClientClass(log, { failPut = false } = {}) {
    return class FakeClient {
      connect(config) { log.push(["connect", config]); return Promise.resolve(); }
      mkdir(p, recursive) { log.push(["mkdir", p, recursive]); return Promise.resolve(); }
      async put(src, p) { log.push(["put", p]); if (failPut) throw new Error("disk full"); await collect(src); }
      rename(a, b) { log.push(["rename", a, b]); return Promise.resolve(); }
      delete(p, quiet) { log.push(["delete", p, quiet]); return Promise.resolve(); }
      stat(p) { log.push(["stat", p]); return Promise.resolve({}); }
      createReadStream(p) { log.push(["read", p]); return Readable.from([Buffer.from("remote")]); }
      end() { log.push(["end"]); return Promise.resolve(); }
    };
  }
  const key = newStorageKey(new Date("2026-10-05T00:00:00Z"));

  it("normalizes OpenSSH and hex fingerprints to the same value", () => {
    const hex = Buffer.from("a".repeat(32)).toString("hex");
    expect(normalizeFingerprint(ENV.SFTP_HOST_FINGERPRINT)).toBe(hex);
    expect(normalizeFingerprint(hex.toUpperCase())).toBe(hex);
    expect(normalizeFingerprint(hex.replace(/(..)/g, "$1:").slice(0, -1))).toBe(hex);
  });

  it("connects with the pinned host key, uploads to .part and renames", async () => {
    const log = [];
    const driver = createSftpDriver({ env: ENV, Client: fakeClientClass(log) });
    await driver.put(key, Readable.from([Buffer.from("x")]));

    const config = log.find(([op]) => op === "connect")[1];
    expect(config).toMatchObject({ host: "10.0.0.50", port: 2222, username: "chams", hostHash: "sha256", readyTimeout: 15000 });
    const target = `/data/chams/${key}`;
    expect(log).toContainEqual(["put", `${target}.part`]);
    expect(log).toContainEqual(["rename", `${target}.part`, target]);
    expect(log.at(-1)).toEqual(["end"]);
  });

  it("the host verifier accepts the pinned key and refuses any other", () => {
    const log = [];
    createSftpDriver({ env: ENV, Client: fakeClientClass(log) }).health();
    return vi.waitFor(() => expect(log.some(([op]) => op === "connect")).toBe(true)).then(() => {
      const { hostVerifier } = log.find(([op]) => op === "connect")[1];
      expect(hostVerifier(Buffer.from("a".repeat(32)).toString("hex"))).toBe(true);
      expect(hostVerifier(Buffer.from("b".repeat(32)).toString("hex"))).toBe(false);
    });
  });

  it("cleans up the partial file and closes the connection when the upload fails", async () => {
    const log = [];
    const driver = createSftpDriver({ env: ENV, Client: fakeClientClass(log, { failPut: true }) });
    await expect(driver.put(key, Readable.from(["x"]))).rejects.toThrow("disk full");
    expect(log).toContainEqual(["delete", `/data/chams/${key}.part`, true]);
    expect(log.at(-1)).toEqual(["end"]);
  });

  it("streams a download and closes the connection afterwards", async () => {
    const log = [];
    const driver = createSftpDriver({ env: ENV, Client: fakeClientClass(log) });
    const stream = await driver.getStream(key);
    expect((await collect(stream)).toString()).toBe("remote");
    await vi.waitFor(() => expect(log.at(-1)).toEqual(["end"]));
  });

  it("refuses to run without a pinned host key or credentials", async () => {
    const { SFTP_HOST_FINGERPRINT: _pin, ...noPin } = ENV;
    void _pin;
    await expect(createSftpDriver({ env: noPin, Client: fakeClientClass([]) }).put(key, Readable.from(["x"]))).rejects.toThrow(/SFTP_HOST_FINGERPRINT is required/);
    await expect(createSftpDriver({ env: {}, Client: fakeClientClass([]) }).remove(key)).rejects.toThrow(/not configured/);
  });

  it("health never leaks credentials or addresses", async () => {
    const Broken = class { connect() { return Promise.reject(new Error("connect ECONNREFUSED 10.0.0.50:2222 user chams password s3cret-password")); } end() { return Promise.resolve(); } };
    const result = await createSftpDriver({ env: ENV, Client: Broken }).health();
    expect(result).toEqual({ ok: false, reason: "The storage server cannot be reached." });
    expect(JSON.stringify(result)).not.toMatch(/s3cret|10\.0\.0\.50/);
  });

  it("never lets a bad key reach the server", async () => {
    const log = [];
    const driver = createSftpDriver({ env: ENV, Client: fakeClientClass(log) });
    await expect(driver.remove("../../etc/passwd")).rejects.toThrow(/Invalid storage key/);
    expect(log.some(([op]) => op === "delete")).toBe(false);
  });
});
