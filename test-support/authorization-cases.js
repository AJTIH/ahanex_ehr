// The mandatory authorization test pattern (doc/development/testing-standard.md "Authorization tests").
// One call registers the cases every permission-gated service function needs:
//
//   1. no session            - no actor at all is refused and nothing is touched; a signed-out caller never reaches the service
//   2. no permission         - a signed-in user without the right gets FORBIDDEN
//   3. wrong campus          - the right held at ANOTHER campus does not count here
//   4. scoped only           - (campus-wide operations) the right held for just one organization / department / own records
//                              never opens a campus-wide operation: a scoped right must not widen an ordinary check
//   5. right permission      - allowed
//   plus, for data that belongs to part of the campus (`scoped`):
//   6. wrong scope           - the right held for another organization / department is refused (or sees nothing)
//   7. right scope           - the right held for the record's own organization / department / owner is allowed
//
// Usage (inside a test file that has already mocked its repositories):
//
//   authorizationCases({
//     name: "sessionAdminService.list",
//     right: "SESSION.VIEW",
//     call: (actor) => sessionAdminService.list(actor),
//     untouched: () => expect(repo.listLive).not.toHaveBeenCalled(),
//   });
//
//   authorizationCases({
//     name: "employeeService.get (record in organization 3)",
//     right: "HR.EMPLOYEE.VIEW",
//     call: (actor) => employeeService.get(actor, 41),
//     scoped: { allowed: { organizationIds: [3] }, notAllowed: { organizationIds: [9] } },
//   });
//
// `scoped` marks the operation as scope-aware: cases 4 is replaced by 6 and 7, and `call` must read ONE fixed record
// that lives in organization 3 / department 30 / owned by user id 10 (what the `allowed` grant names). For a list,
// give `outsideSeesNothing(result)` instead of expecting a refusal. Only `mocks` that hide data (repositories) may be
// set up by the caller; the authorization helpers themselves are never mocked, so a regression in them is caught here.
import { describe, expect, it } from "vitest";
import { OTHER_CAMPUS_ID, makeActor } from "./actors.js";

export function authorizationCases({ name, right, call, untouched = () => {}, scoped = null, outsideSeesNothing = null, extraAllowed = null }) {
  describe(`authorization: ${name} [${right}]`, () => {
    it("refuses a caller with no session, and touches nothing", async () => {
      await expect(Promise.resolve().then(() => call(null))).rejects.toBeTruthy();
      untouched();
    });

    it("refuses a signed-in user who does not hold the right (FORBIDDEN)", async () => {
      const actor = makeActor({ permissions: ["DASHBOARD.VIEW"] });
      await expect(call(actor)).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
      untouched();
    });

    it("refuses a user who holds the right only at another campus", async () => {
      const actor = makeActor({ permissions: [], elsewhere: [right] });
      expect(actor.permissions.get(OTHER_CAMPUS_ID).has(right)).toBe(true);
      await expect(call(actor)).rejects.toMatchObject({ code: "FORBIDDEN" });
      untouched();
    });

    if (!scoped) {
      it("refuses a user who holds the right only for part of the campus (a scoped right never opens a campus-wide operation)", async () => {
        for (const grant of [{ organizationIds: [3] }, { departmentIds: [30] }, { self: true }]) {
          const actor = makeActor({ permissions: [], scoped: { [right]: grant } });
          await expect(call(actor)).rejects.toMatchObject({ code: "FORBIDDEN" });
        }
        untouched();
      });
    }

    it("allows a user who holds the right campus-wide", async () => {
      const actor = makeActor({ permissions: [right] });
      const result = await call(actor);
      if (extraAllowed) await extraAllowed(result, actor);
    });

    if (scoped) {
      it("refuses, or shows nothing to, a user whose scope does not cover the record", async () => {
        const actor = makeActor({ permissions: [], scoped: { [right]: scoped.notAllowed } });
        if (outsideSeesNothing) {
          outsideSeesNothing(await call(actor));
        } else {
          await expect(call(actor)).rejects.toMatchObject({ code: "FORBIDDEN" });
        }
      });

      it("allows a user whose scope covers the record", async () => {
        const actor = makeActor({ id: 10, permissions: [], scoped: { [right]: scoped.allowed } });
        const result = await call(actor);
        if (extraAllowed) await extraAllowed(result, actor);
      });
    }
  });
}
