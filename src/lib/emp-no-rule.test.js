import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Owner rule (CLAUDE.md, doc/development/ui-standard.md section 11): employees are shown by Emp No only. The Emp ID is an internal key.
// Every screen file (components, pages, app routes) must be free of the words "Emp ID" / "Employee ID" and of the emp_id / empId fields.
const ROOT = join(process.cwd(), "src");
const FORBIDDEN = /Emp ID|Employee ID|\bemp_id\b|\bempId\b|\blastEmpId\b/;

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" || name === "test" || name === "integration" ? [] : walk(path);
    return [path];
  });
}

const isScreenFile = (path) => /\.jsx$/.test(path) || /[\\/]pages[\\/][^\\/]+\.js$/.test(path) || /[\\/]app[\\/].*page\.js$/.test(path);

describe("Emp No only (never the Emp ID) on screen", () => {
  const files = walk(ROOT).filter((path) => isScreenFile(path) && !/\.test\./.test(path));

  it("finds the screen files to check", () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it("none of them shows, labels or reads the Emp ID", () => {
    const offenders = files.filter((path) => FORBIDDEN.test(readFileSync(path, "utf8"))).map((path) => path.replace(ROOT, "src"));
    expect(offenders).toEqual([]);
  });
});
