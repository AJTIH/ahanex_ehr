import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

describe("HR worker module hook", () => {
  it("lets plain node import the services and use the request-context stub", () => {
    const code = `
      const { employmentService } = await import("@/features/employee/services/employmentService");
      const { getRequestContext } = await import("@/lib/auth/request-context");
      const ctx = await getRequestContext();
      console.log(JSON.stringify({ fn: typeof employmentService.issueEmpNo, ctx }));
      process.exit(0);
    `;
    const result = spawnSync(
      process.execPath,
      ["--import", "./worker/register.mjs", "--input-type=module", "-e", code],
      { cwd: process.cwd(), encoding: "utf8" },
    );
    expect(result.status, result.stderr).toBe(0);
    const out = JSON.parse(result.stdout.trim().split("\n").pop());
    expect(out.fn).toBe("function");
    expect(out.ctx).toEqual({ ip: "system", userAgent: "hr-worker" });
  });
});
