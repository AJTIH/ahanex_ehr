import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { EICAR } from "../../../../test-support/eicar.js";
import { createDefenderScanner } from "@/lib/storage/defender-scanner";
import { createMockScanner } from "@/lib/storage/mock-scanner";
import { getScanner } from "@/lib/storage/virus-scanner";

const dir = await fs.mkdtemp(path.join(os.tmpdir(), "chams-scan-test-"));
afterAll(() => fs.rm(dir, { recursive: true, force: true }));
const write = async (name, content) => {
  const file = path.join(dir, name);
  await fs.writeFile(file, content);
  return file;
};

// exec stand-in: powershell (health) answers "True"/"False"; MpCmdRun exits with the given code.
function fakeExec({ enabled = "True", scanExit = 0, scanError } = {}) {
  return vi.fn(async (file) => {
    if (file === "powershell.exe") return { stdout: `${enabled}\r\n` };
    if (scanError) throw scanError;
    if (scanExit !== 0) throw Object.assign(new Error("exit"), { code: scanExit });
    return { stdout: "" };
  });
}

describe("defender scanner", () => {
  const exe = process.execPath; // any file that exists, so the "installed" check passes

  it("exit 0 → CLEAN, and uses the safe command line (no shell, report only)", async () => {
    const exec = fakeExec();
    const scanner = createDefenderScanner({ path: exe, exec });
    expect(await scanner.scan(await write("a.pdf", "x"))).toMatchObject({ status: "CLEAN" });
    const [file, args, options] = exec.mock.calls.find(([f]) => f === exe);
    expect(file).toBe(exe);
    expect(args).toEqual(expect.arrayContaining(["-Scan", "-ScanType", "3", "-File", "-DisableRemediation"]));
    expect(options.timeout).toBeGreaterThan(0);
  });

  it("exit 2 → INFECTED", async () => {
    const scanner = createDefenderScanner({ path: exe, exec: fakeExec({ scanExit: 2 }) });
    expect(await scanner.scan(await write("b.pdf", "x"))).toMatchObject({ status: "INFECTED" });
  });

  it("any other exit code → ERROR (fails closed, never CLEAN)", async () => {
    const scanner = createDefenderScanner({ path: exe, exec: fakeExec({ scanExit: 1 }) });
    expect(await scanner.scan(await write("c.pdf", "x"))).toMatchObject({ status: "ERROR" });
  });

  it("a timeout → ERROR with a timeout message", async () => {
    const scanner = createDefenderScanner({ path: exe, exec: fakeExec({ scanError: Object.assign(new Error("t"), { killed: true }) }) });
    expect(await scanner.scan(await write("d.pdf", "x"))).toMatchObject({ status: "ERROR", detail: expect.stringMatching(/timed out/) });
  });

  it("Defender switched off → ERROR without scanning (a scan would prove nothing)", async () => {
    const exec = fakeExec({ enabled: "False" });
    const scanner = createDefenderScanner({ path: exe, exec });
    expect(await scanner.scan(await write("e.pdf", "x"))).toMatchObject({ status: "ERROR", detail: expect.stringMatching(/turned off/) });
    expect(exec.mock.calls.some(([f]) => f === exe)).toBe(false);
  });

  it("scanner executable missing → not healthy, ERROR", async () => {
    const scanner = createDefenderScanner({ path: path.join(dir, "no-such.exe"), exec: fakeExec() });
    expect((await scanner.health()).ok).toBe(false);
    expect(await scanner.scan(await write("f.pdf", "x"))).toMatchObject({ status: "ERROR" });
  });

  it("caches the health check for a minute", async () => {
    const exec = fakeExec();
    const scanner = createDefenderScanner({ path: exe, exec });
    await scanner.health();
    await scanner.health();
    expect(exec.mock.calls.filter(([f]) => f === "powershell.exe")).toHaveLength(1);
  });
});

describe("mock scanner", () => {
  it("flags the EICAR test string and passes normal files", async (ctx) => {
    const scanner = createMockScanner();
    let infected;
    try {
      infected = await scanner.scan(await write("virus.txt", EICAR));
    } catch (error) {
      // A live antivirus (Windows Defender) blocks reading the EICAR file: the machine is protected, the test cannot run here.
      if (["UNKNOWN", "EPERM", "EACCES"].includes(error?.code)) ctx.skip("antivirus blocked the EICAR test file on this machine");
      throw error;
    }
    expect(infected).toMatchObject({ status: "INFECTED" });
    expect(await scanner.scan(await write("fine.txt", "just text"))).toMatchObject({ status: "CLEAN" });
  });
});

describe("getScanner", () => {
  it("defaults to Defender", () => {
    expect(getScanner({}).name).toBe("defender");
  });

  it("allows the mock in development", () => {
    expect(getScanner({ VIRUS_SCANNER: "mock", NODE_ENV: "development" }).name).toBe("mock");
  });

  it("REFUSES the mock in production", () => {
    expect(() => getScanner({ VIRUS_SCANNER: "mock", NODE_ENV: "production" })).toThrow(/not allowed in production/);
  });

  it("the e2e opt-in flag is the ONLY way around the production guard", () => {
    expect(getScanner({ VIRUS_SCANNER: "mock", NODE_ENV: "production", ALLOW_INSECURE_TEST_BACKENDS: "1" }).name).toBe("mock");
    expect(() => getScanner({ VIRUS_SCANNER: "mock", NODE_ENV: "production", ALLOW_INSECURE_TEST_BACKENDS: "true" })).toThrow(/not allowed in production/);
  });

  it("refuses an unknown scanner", () => {
    expect(() => getScanner({ VIRUS_SCANNER: "none" })).toThrow(/Unknown VIRUS_SCANNER/);
  });
});
