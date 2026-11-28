import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { extensionOf, verifyFileType } from "@/lib/storage/type-detect";

const dir = await fs.mkdtemp(path.join(os.tmpdir(), "chams-type-test-"));
afterAll(() => fs.rm(dir, { recursive: true, force: true }));

const ALL = ["pdf", "png", "jpg", "jpeg", "webp", "txt", "csv", "docx"];
const file = async (name, bytes) => {
  const target = path.join(dir, name);
  await fs.writeFile(target, bytes);
  return target;
};

// A real 1x1 PNG (file-type checks the chunk structure, not just the signature).
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from("JFIF\0"), Buffer.alloc(40)]);
const PDF = Buffer.from("%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n");
const EXE = Buffer.concat([Buffer.from("MZ"), Buffer.alloc(60), Buffer.from("This program cannot be run in DOS mode.")]);

describe("verifyFileType (decided from the file's own bytes)", () => {
  it.each([
    ["a.png", PNG, "png", "image/png"],
    ["a.jpg", JPG, "jpg", "image/jpeg"],
    ["b.jpeg", JPG, "jpeg", "image/jpeg"],
    ["a.pdf", PDF, "pdf", "application/pdf"],
    ["a.txt", Buffer.from("Plain notes\nline two é"), "txt", "text/plain"],
    ["a.csv", Buffer.from("name,qty\nbed,4\n"), "csv", "text/csv"],
  ])("accepts %s", async (name, bytes, extension, mime) => {
    expect(await verifyFileType(await file(name, bytes), extension, ALL)).toEqual({ extension, mime });
  });

  it.each([
    ["an .exe renamed to .pdf", "x1.pdf", EXE, "pdf"],
    ["an .exe renamed to .png", "x2.png", EXE, "png"],
    ["a PNG renamed to .pdf", "x3.pdf", PNG, "pdf"],
    ["a PDF renamed to .png", "x4.png", PDF, "png"],
    ["a binary renamed to .txt", "x5.txt", Buffer.from([0x00, 0x01, 0x02, 0xff, 0xfe]), "txt"],
    ["invalid UTF-8 as .csv", "x6.csv", Buffer.from([0x61, 0xc3, 0x28, 0x62]), "csv"],
    ["a fake .docx that is not a zip", "x7.docx", Buffer.from("not really a document"), "docx"],
    ["an empty file", "x8.pdf", Buffer.alloc(0), "pdf"],
  ])("refuses %s", async (_label, name, bytes, extension) => {
    expect(await verifyFileType(await file(name, bytes), extension, ALL)).toBeNull();
  });

  it("refuses an extension the purpose does not allow, even with matching bytes", async () => {
    expect(await verifyFileType(await file("y.pdf", PDF), "pdf", ["png"])).toBeNull();
  });

  it("refuses an extension that has no known type", async () => {
    expect(await verifyFileType(await file("z.exe", EXE), "exe", ["exe"])).toBeNull();
  });

  it("is case-insensitive about the extension", async () => {
    expect(await verifyFileType(await file("c.pdf", PDF), "PDF", ALL)).toMatchObject({ extension: "pdf" });
  });
});

describe("extensionOf", () => {
  it.each([["a.PDF", "pdf"], ["archive.tar.gz", "gz"], ["noextension", ""], [".env", "env"], ["trailing.", ""]])("%j → %j", (name, ext) => {
    expect(extensionOf(name)).toBe(ext);
  });
});
