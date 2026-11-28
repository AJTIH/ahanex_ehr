// The version shown on screen comes from Version.MD, the project's changelog: the FIRST release heading, e.g.
//   ## [1.0.1] - 2026-10-21 (build 8)
// scripts/bump-version.js (run by the pre-push hook and `npm run release:*`) writes a new heading for every release, so the
// number on screen follows the changelog. "## [Unreleased]" is skipped: it has no version.
// Pure (no Node imports) so next.config.mjs, the app and the tests can all share it.

const RELEASE_HEADING = /^##\s*\[(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\][^\n]*?\(build\s+(\d+)\)/m;

// Returns { version, build } for the newest release in the changelog text, or null when there is none.
export function parseLatestRelease(markdown) {
  const match = RELEASE_HEADING.exec(String(markdown ?? ""));
  return match ? { version: match[1], build: Number(match[2]) } : null;
}

// "v1.0.1 · build 8" — empty when the version is unknown, so nothing half-formed is ever shown.
export function formatVersion(version, build) {
  if (!version) return "";
  return build ? `v${version} · build ${build}` : `v${version}`;
}
