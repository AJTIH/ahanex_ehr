import { describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";

vi.mock("@/lib/auth", async () => {
  const { listAccessibleModules } = await import("@/lib/auth/module-access");
  return { requireUser: vi.fn(), listAccessibleModules };
});
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.1" })) }));
vi.mock("@/services/auditService", () => ({ auditService: { recordSafe: vi.fn() } }));
vi.mock("@/features/modules/services/homeService", () => ({ homeService: { getOverview: vi.fn(async () => ({})) } }));

const { requireUser } = await import("@/lib/auth");
const { homeService } = await import("@/features/modules/services/homeService");
const { default: ModulesPage } = await import("@/features/modules/pages/modules-page");

// Regression: with an expired or forged session cookie the page used getCurrentUser() and crashed on
// `null` (a logged 500), because Next.js renders a page in parallel with its layout's redirect.
describe("ModulesPage", () => {
  it("requires a session itself and does no work without one", async () => {
    const redirect = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/login;307;" });
    requireUser.mockRejectedValue(redirect);
    await expect(ModulesPage()).rejects.toBe(redirect);
    expect(homeService.getOverview).not.toHaveBeenCalled();
  });

  it("renders for a signed-in user", async () => {
    const user = makeActor({ permissions: ["CAMPUS.ACCESS"] });
    requireUser.mockResolvedValue(user);
    const page = await ModulesPage();
    expect(page).toBeTruthy();
    expect(homeService.getOverview).toHaveBeenCalledWith(user);
  });
});
