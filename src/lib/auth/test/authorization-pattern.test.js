import { beforeEach, describe, expect, it, vi } from "vitest";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("next/navigation", () => ({ redirect: vi.fn(), forbidden: vi.fn() }));
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.1" })) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));

const { requirePermission, requireScope } = await import("@/lib/auth/authorization");
const { scopeAllows } = await import("@/lib/auth/scope");
const { errors } = await import("@/lib/errors");

// The shape every later service follows. `readRecord` stands for the repository.
const readRecord = vi.fn();
const campusWideService = {
  async list(actor) {
    await requirePermission(actor, "THING.VIEW");
    return readRecord();
  },
};
const scopedService = {
  // one record that lives in organization 3, department 30, owned by user 10
  async get(actor) {
    const scope = await requireScope(actor, "THING.VIEW");
    const record = { organizationId: 3, departmentId: 30, ownerUserId: 10 };
    if (!scopeAllows(scope, record, actor)) throw errors.forbidden();
    return readRecord();
  },
};

beforeEach(() => readRecord.mockResolvedValue([]));

authorizationCases({
  name: "campus-wide example list",
  right: "THING.VIEW",
  call: (actor) => campusWideService.list(actor),
  untouched: () => expect(readRecord).not.toHaveBeenCalled(),
});

describe.each([
  ["organization", { organizationIds: [3] }, { organizationIds: [9] }],
  ["department", { departmentIds: [30] }, { departmentIds: [31] }],
  ["own records", { self: true }, { organizationIds: [9] }],
])("scope-aware example record (%s)", (_label, allowed, notAllowed) => {
  authorizationCases({
    name: `scope-aware example get (${_label})`,
    right: "THING.VIEW",
    call: (actor) => scopedService.get(actor),
    untouched: () => expect(readRecord).not.toHaveBeenCalled(),
    scoped: { allowed, notAllowed },
  });
});
