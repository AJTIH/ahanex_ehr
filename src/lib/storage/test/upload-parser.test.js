import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { receiveUpload, sanitizeFileName } from "@/lib/storage/upload-parser";

const dir = await fs.mkdtemp(path.join(os.tmpdir(), "chams-parser-test-"));
afterAll(() => fs.rm(dir, { recursive: true, force: true }));

const MB = 1024 * 1024;
const OPTIONS = { maxBytes: 1 * MB, allowedExtensions: ["pdf", "txt"], dir };

function uploadRequest(parts, headers = {}) {
  const form = new FormData();
  for (const [name, value, filename] of parts) (filename ? form.append(name, value, filename) : form.append(name, value));
  return new Request("http://localhost/api/files/upload", { method: "POST", body: form, headers });
}
const filePart = (content, filename, type = "application/pdf") => ["file", new Blob([content], { type }), filename];
const leftovers = async () => (await fs.readdir(dir)).filter((name) => name.endsWith(".part"));

describe("sanitizeFileName", () => {
  it.each([
    ["report.pdf", "report.pdf"],
    ["C:\\Users\\x\\..\\secret\\report.pdf", "report.pdf"],
    ["../../etc/passwd", "passwd"],
    ["..hidden.pdf", "hidden.pdf"],
    ['bad<name>:"|?*.pdf', "badname.pdf"],
    ["ctrl\u0000\u001fchars.pdf", "ctrlchars.pdf"],
    ["", "file"],
    ["....", "file"],
  ])("%j → %j", (raw, expected) => {
    expect(sanitizeFileName(raw)).toBe(expected);
  });

  it("keeps the extension when shortening a very long name", () => {
    const name = sanitizeFileName(`${"a".repeat(400)}.pdf`);
    expect(name.length).toBeLessThanOrEqual(150);
    expect(name.endsWith(".pdf")).toBe(true);
  });
});

describe("receiveUpload", () => {
  it("streams the file to a random temp path and reports the real size", async () => {
    const result = await receiveUpload(uploadRequest([filePart("%PDF-1.4 hello", "Leave policy.pdf"), ["note", "hi"]]), OPTIONS);
    expect(result).toMatchObject({ originalName: "Leave policy.pdf", extension: "pdf", size: 14, fields: { note: "hi" } });
    expect(path.dirname(result.tempPath)).toBe(dir);
    expect(path.basename(result.tempPath)).toMatch(/^[a-f0-9]{32}\.part$/); // never the client's name
    expect(await fs.readFile(result.tempPath, "utf8")).toBe("%PDF-1.4 hello");
    await fs.rm(result.tempPath);
  });

  it("refuses a file over the limit and leaves nothing behind", async () => {
    await expect(receiveUpload(uploadRequest([filePart(Buffer.alloc(MB + 10), "big.pdf")]), OPTIONS)).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      message: expect.stringMatching(/too large.*1 MB/),
    });
    expect(await leftovers()).toEqual([]);
  });

  it("refuses an extension the purpose does not allow, before storing anything", async () => {
    await expect(receiveUpload(uploadRequest([filePart("MZ", "setup.exe", "application/octet-stream")]), OPTIONS)).rejects.toMatchObject({
      message: expect.stringMatching(/not allowed here/),
    });
    expect(await leftovers()).toEqual([]);
  });

  it("refuses a second file", async () => {
    await expect(receiveUpload(uploadRequest([filePart("a", "a.pdf"), filePart("b", "b.pdf")]), OPTIONS)).rejects.toMatchObject({
      message: expect.stringMatching(/one file at a time/),
    });
    expect(await leftovers()).toEqual([]);
  });

  it("refuses an empty file and a request with no file", async () => {
    await expect(receiveUpload(uploadRequest([filePart("", "empty.pdf")]), OPTIONS)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(receiveUpload(uploadRequest([["note", "only a field"]]), OPTIONS)).rejects.toMatchObject({
      message: expect.stringMatching(/Choose a file/),
    });
  });

  it("refuses a request that is not multipart", async () => {
    const request = new Request("http://localhost/x", { method: "POST", body: "{}", headers: { "content-type": "application/json" } });
    await expect(receiveUpload(request, OPTIONS)).rejects.toMatchObject({ message: expect.stringMatching(/form upload/) });
  });

  it("refuses early when Content-Length is far over the limit", async () => {
    const request = uploadRequest([filePart("x", "a.pdf")], { "content-length": String(50 * MB) });
    await expect(receiveUpload(request, OPTIONS)).rejects.toMatchObject({ message: expect.stringMatching(/too large/) });
  });

  it("refuses too many form fields", async () => {
    const fields = Array.from({ length: 15 }, (_, i) => [`f${i}`, "v"]);
    await expect(receiveUpload(uploadRequest([...fields, filePart("a", "a.pdf")]), OPTIONS)).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
    });
    expect(await leftovers()).toEqual([]);
  });

  it("a path-traversal file name cannot escape the quarantine folder", async () => {
    const result = await receiveUpload(uploadRequest([filePart("%PDF", "..\\..\\..\\windows\\evil.pdf")]), OPTIONS);
    expect(result.originalName).toBe("evil.pdf");
    expect(path.dirname(result.tempPath)).toBe(dir);
    await fs.rm(result.tempPath);
  });
});
