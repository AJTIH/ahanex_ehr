#!/usr/bin/env node
/**
 * Bumps package.json's semantic version + monotonic build number and
 * prepends a changelog entry to Version.MD. Invoked manually via
 * `npm run release:<major|minor|patch>` or automatically by the
 * pre-push git hook (scripts/git-hooks/pre-push), which always bumps patch.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PKG_PATH = path.join(ROOT, "package.json");
const CHANGELOG_PATH = path.join(ROOT, "Version.MD");

const bumpType = process.argv[2] || "patch";
if (!["major", "minor", "patch"].includes(bumpType)) {
  console.error(`Unknown bump type "${bumpType}". Use major, minor, or patch.`);
  process.exit(1);
}

function run(cmd) {
  return execSync(cmd, { cwd: ROOT }).toString().trim();
}

function nextVersion(current, type) {
  const [major, minor, patch] = current.split(".").map(Number);
  if (type === "major") return `${major + 1}.0.0`;
  if (type === "minor") return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

function changesSinceLastRelease() {
  try {
    const lastRelease = run('git log --grep="^chore(release):" -1 --format=%H');
    const range = lastRelease ? `${lastRelease}..HEAD` : "HEAD";
    const log = run(`git log ${range} --pretty=format:"- %s"`);
    return log || "- No commit messages captured for this build.";
  } catch {
    return "- No commit messages captured for this build.";
  }
}

function writeChangelogEntry(version, buildNumber) {
  const today = new Date().toISOString().slice(0, 10);
  const entry = `## [${version}] - ${today} (build ${buildNumber})\n\n${changesSinceLastRelease()}\n\n`;

  const header =
    "# Version History\n\n" +
    "All notable changes to this project are documented here.\n" +
    "Format based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versioning follows [SemVer](https://semver.org/).\n\n";

  let changelog = fs.existsSync(CHANGELOG_PATH)
    ? fs.readFileSync(CHANGELOG_PATH, "utf8")
    : header;

  const insertAt = changelog.indexOf("\n## ");
  changelog =
    insertAt === -1
      ? changelog.trimEnd() + "\n\n" + entry
      : changelog.slice(0, insertAt + 1) + "\n" + entry + changelog.slice(insertAt + 1);

  fs.writeFileSync(CHANGELOG_PATH, changelog);
}

const pkg = JSON.parse(fs.readFileSync(PKG_PATH, "utf8"));
const version = nextVersion(pkg.version, bumpType);
const buildNumber = (pkg.buildNumber || 0) + 1;

pkg.version = version;
pkg.buildNumber = buildNumber;
fs.writeFileSync(PKG_PATH, JSON.stringify(pkg, null, 2) + "\n");

writeChangelogEntry(version, buildNumber);

console.log(`Bumped version to ${version} (build ${buildNumber})`);
