import "server-only";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

const DEFAULT_PATH = "C:\\Program Files\\Windows Defender\\MpCmdRun.exe";
const SCAN_TIMEOUT_MS = 120_000;
const HEALTH_TIMEOUT_MS = 15_000;
const HEALTH_CACHE_MS = 60_000;

// MpCmdRun.exe exit codes: 0 = no threat found, 2 = threat found, anything else = the scan did not complete.
// -ScanType 3 scans one custom file; -DisableRemediation means it only REPORTS (CHAMS deletes the temp file itself).
// Arguments go through execFile (no shell), so a file name can never inject a command.
export function createDefenderScanner({ path: exePath, exec = run } = {}) {
  const executable = exePath || DEFAULT_PATH;
  let cached = null; // { at, result }

  // Defender can be switched off (e.g. replaced by another antivirus); a "scan" then would prove nothing.
  // So scanning is only trusted while Defender reports itself enabled — checked at most once a minute.
  async function health() {
    if (cached && Date.now() - cached.at < HEALTH_CACHE_MS) return cached.result;
    let result;
    try {
      await fs.access(executable);
      const { stdout } = await exec(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", "(Get-MpComputerStatus).AntivirusEnabled"],
        { timeout: HEALTH_TIMEOUT_MS, windowsHide: true },
      );
      result = String(stdout).trim() === "True"
        ? { ok: true }
        : { ok: false, reason: "Windows Defender antivirus is turned off on this server." };
    } catch {
      result = { ok: false, reason: "Windows Defender could not be reached on this server." };
    }
    cached = { at: Date.now(), result };
    return result;
  }

  async function scan(filePath) {
    const state = await health();
    if (!state.ok) return { status: "ERROR", detail: state.reason };
    try {
      await exec(executable, ["-Scan", "-ScanType", "3", "-File", path.resolve(filePath), "-DisableRemediation"], {
        timeout: SCAN_TIMEOUT_MS,
        windowsHide: true,
      });
      return { status: "CLEAN", detail: "No threat found." };
    } catch (error) {
      if (error?.code === 2) return { status: "INFECTED", detail: "Windows Defender found a threat." };
      return { status: "ERROR", detail: error?.killed ? "The virus scan timed out." : "The virus scan could not be completed." };
    }
  }

  return { name: "defender", health, scan };
}
