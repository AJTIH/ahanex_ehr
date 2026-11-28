// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back: vi.fn(), refresh: vi.fn() }), usePathname: () => "/settings/access-review" }));

const { ReviewFilters } = await import("@/features/review/components/review-filters");

const ROLES = [{ code: "VIEWER", name: "Viewer" }, { code: "HR_OFFICER", name: "HR Officer" }];
const DEFAULT = { role: "", status: "", q: "" };
const show = (filters = DEFAULT) => render(<ReviewFilters filters={filters} roleOptions={ROLES} />);
const setup = () => userEvent.setup({ pointerEventsCheck: 0 });
async function pick(user, label, option) {
  await user.click(screen.getByRole("combobox", { name: label }));
  await user.click(await screen.findByRole("option", { name: option }, { timeout: 4000 }));
}

beforeEach(() => vi.clearAllMocks());

describe("ReviewFilters", () => {
  it("is a labelled form showing the search the server resolved", () => {
    show({ ...DEFAULT, q: "asha" });
    expect(screen.getByRole("form", { name: "Filter the access review" })).toBeTruthy();
    expect(screen.getByLabelText("Name or code").value).toBe("asha");
    expect(screen.getByLabelText("Name or code").maxLength).toBe(100);
  });

  it("Apply with nothing chosen goes to the bare list", async () => {
    const user = setup();
    show();
    await user.click(screen.getByRole("button", { name: "Apply" }));
    expect(push).toHaveBeenCalledWith("/settings/access-review");
  });

  it("puts the chosen role, status and trimmed name in the URL", async () => {
    const user = setup();
    show();
    await pick(user, "Role", "Viewer");
    await pick(user, "Account", "Locked");
    await user.type(screen.getByLabelText("Name or code"), "  asha ");
    await user.click(screen.getByRole("button", { name: "Apply" }));
    const url = new URL(push.mock.calls[0][0], "http://x");
    expect(url.pathname).toBe("/settings/access-review");
    expect(Object.fromEntries(url.searchParams)).toEqual({ role: "VIEWER", status: "LOCKED", q: "asha" });
  });

  it("offers 'No role assigned' as the NONE role", async () => {
    const user = setup();
    show();
    await pick(user, "Role", "No role assigned");
    await user.click(screen.getByRole("button", { name: "Apply" }));
    expect(push).toHaveBeenCalledWith("/settings/access-review?role=NONE");
  });

  it("Reset goes to the bare list", async () => {
    const user = setup();
    show({ role: "VIEWER", status: "ACTIVE", q: "x" });
    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(push).toHaveBeenCalledWith("/settings/access-review");
  });
});
