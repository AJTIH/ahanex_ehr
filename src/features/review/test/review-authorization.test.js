import { beforeEach, vi, expect } from "vitest";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.8" })) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/review/repositories/reviewRepository", () => ({ listRows: vi.fn(), countRows: vi.fn(), summary: vi.fn(), listRoleOptions: vi.fn() }));

const repo = await import("@/features/review/repositories/reviewRepository");
const { reviewService } = await import("@/features/review/services/reviewService");

beforeEach(() => {
  repo.listRows.mockResolvedValue([]);
  repo.countRows.mockResolvedValue(0);
  repo.summary.mockResolvedValue({ users: 0 });
  repo.listRoleOptions.mockResolvedValue([]);
});

authorizationCases({
  name: "reviewService.list",
  right: "REVIEW.VIEW",
  call: (actor) => reviewService.list(actor),
  untouched: () => expect(repo.listRows).not.toHaveBeenCalled(),
});
