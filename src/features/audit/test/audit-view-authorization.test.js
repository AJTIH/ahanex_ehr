import { beforeEach, vi, expect } from "vitest";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.5" })) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/repositories/auditRepository", () => ({ searchEvents: vi.fn(), countEvents: vi.fn(), distinctTypes: vi.fn(), getEventValues: vi.fn() }));

const repo = await import("@/repositories/auditRepository");
const { auditViewService } = await import("@/features/audit/services/auditViewService");

beforeEach(() => {
  repo.searchEvents.mockResolvedValue([]);
  repo.countEvents.mockResolvedValue(0);
  repo.distinctTypes.mockResolvedValue({ eventTypes: [], entityTypes: [] });
  repo.getEventValues.mockResolvedValue({ id: 9, old_values: null, new_values: null });
});

authorizationCases({
  name: "auditViewService.list",
  right: "AUDIT.VIEW",
  call: (actor) => auditViewService.list(actor, {}, new Date("2026-10-27T04:30:00Z")),
  untouched: () => expect(repo.searchEvents).not.toHaveBeenCalled(),
});

authorizationCases({
  name: "auditViewService.detail",
  right: "AUDIT.VIEW",
  call: (actor) => auditViewService.detail(actor, 9),
  untouched: () => expect(repo.getEventValues).not.toHaveBeenCalled(),
});
