import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { formatVersion, parseLatestRelease } from "@/lib/app-version";

describe("parseLatestRelease (Version.MD -> the version shown on screen)", () => {
  it("takes the newest release heading", () => {
    const md = "# Version History\n\n## [1.0.1] - 2026-10-21 (build 8)\n\n- x\n\n## [1.0.0] - 2026-10-21 (build 7)\n";
    expect(parseLatestRelease(md)).toEqual({ version: "1.0.1", build: 8 });
  });

  it("follows a new entry added on top: that is how the label updates on every release", () => {
    const before = "## [1.0.1] - 2026-10-21 (build 8)\n- a\n";
    const after = "## [1.0.2] - 2026-10-22 (build 9)\n- b\n\n" + before;
    expect(parseLatestRelease(before)).toEqual({ version: "1.0.1", build: 8 });
    expect(parseLatestRelease(after)).toEqual({ version: "1.0.2", build: 9 });
  });

  it("skips '## [Unreleased]', which has no version, wherever it sits", () => {
    expect(parseLatestRelease("## [Unreleased]\n- x\n\n## [0.2.5] - 2026-10-21 (build 6)\n")).toEqual({ version: "0.2.5", build: 6 });
    expect(parseLatestRelease("## [3.1.0] - 2026-11-01 (build 20)\n## [Unreleased]\n")).toEqual({ version: "3.1.0", build: 20 });
  });

  it("handles Windows line endings and multi-digit parts", () => {
    expect(parseLatestRelease("# V\r\n\r\n## [10.22.305] - 2027-01-02 (build 1234)\r\n")).toEqual({ version: "10.22.305", build: 1234 });
  });

  it("accepts a pre-release suffix", () => {
    expect(parseLatestRelease("## [2.0.0-beta.1] - 2026-12-01 (build 40)")).toEqual({ version: "2.0.0-beta.1", build: 40 });
  });

  it.each([
    ["empty", ""],
    ["undefined", undefined],
    ["no release headings", "# Version History\n\nNothing yet.\n"],
    ["a heading without a build number", "## [1.0.0] - 2026-10-21\n"],
    ["a version-looking line that is not a heading", "see [1.0.0] (build 3)\n"],
    ["a three-hash heading", "### [1.0.0] - x (build 3)\n"],
  ])("returns null for %s", (_label, text) => {
    expect(parseLatestRelease(text)).toBeNull();
  });

  it("reads the real Version.MD of this project", () => {
    const release = parseLatestRelease(fs.readFileSync("Version.MD", "utf8"));
    expect(release.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(release.build).toBeGreaterThan(0);
  });
});

describe("formatVersion", () => {
  it("shows version and build", () => {
    expect(formatVersion("1.0.1", 8)).toBe("v1.0.1 · build 8");
    expect(formatVersion("1.0.1", "8")).toBe("v1.0.1 · build 8");
  });

  it("shows the version alone when the build is unknown", () => {
    expect(formatVersion("1.0.1", "")).toBe("v1.0.1");
    expect(formatVersion("1.0.1", undefined)).toBe("v1.0.1");
  });

  it("shows nothing at all when the version is unknown (never half a label)", () => {
    expect(formatVersion("", 8)).toBe("");
    expect(formatVersion(undefined, undefined)).toBe("");
  });
});
