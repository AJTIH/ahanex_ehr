// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back: vi.fn(), refresh: vi.fn() }), usePathname: () => "/settings/audit" }));

const { AuditFilters } = await import("@/features/audit/components/audit-filters");

const FILTERS = { from: "2026-11-01", to: "2026-11-24", eventType: "", entityType: "", actor: "", q: "" };
const EVENTS = ["LOGIN_SUCCESS", "UPDATE"];
const ENTITIES = ["users", "roles"];
const show = (filters = FILTERS) => render(<AuditFilters filters={filters} eventTypes={EVENTS} entityTypes={ENTITIES} />);
const setup = () => userEvent.setup({ pointerEventsCheck: 0 });

beforeEach(() => vi.clearAllMocks());

describe("AuditFilters", () => {
  it("is a labelled form showing the dates and text the server resolved", () => {
    show({ ...FILTERS, actor: "asha", q: "password" });
    expect(screen.getByRole("form", { name: "Filter the audit trail" })).toBeTruthy();
    expect(screen.getByLabelText("From").value).toBe("2026-11-01");
    expect(screen.getByLabelText("To").value).toBe("2026-11-24");
    expect(screen.getByLabelText("Done by").value).toBe("asha");
    expect(screen.getByLabelText("Description contains").value).toBe("password");
  });

  it("limits the free-text fields", () => {
    show();
    expect(screen.getByLabelText("Done by").maxLength).toBe(60);
    expect(screen.getByLabelText("Description contains").maxLength).toBe(100);
  });

  it("Apply puts only the filled filters in the URL, trimmed", async () => {
    const user = setup();
    show();
    await user.type(screen.getByLabelText("Done by"), "  asha ");
    await user.type(screen.getByLabelText("Description contains"), " reset ");
    await user.click(screen.getByRole("button", { name: "Apply" }));
    expect(push).toHaveBeenCalledTimes(1);
    const url = new URL(push.mock.calls[0][0], "http://x");
    expect(url.pathname).toBe("/settings/audit");
    expect(Object.fromEntries(url.searchParams)).toEqual({ from: "2026-11-01", to: "2026-11-24", actor: "asha", q: "reset" });
  });

  it("an event type picked from the list is sent as eventType", async () => {
    const user = setup();
    show();
    await user.click(screen.getByRole("combobox", { name: "Event" }));
    await user.click(await screen.findByRole("option", { name: "UPDATE" }, { timeout: 4000 }));
    await user.click(screen.getByRole("button", { name: "Apply" }));
    expect(new URL(push.mock.calls[0][0], "http://x").searchParams.get("eventType")).toBe("UPDATE");
  });

  it("'All events' and 'All records' are left out of the URL", async () => {
    const user = setup();
    show();
    await user.click(screen.getByRole("button", { name: "Apply" }));
    const params = new URL(push.mock.calls[0][0], "http://x").searchParams;
    expect(params.has("eventType")).toBe(false);
    expect(params.has("entityType")).toBe(false);
  });

  it("Reset goes to the bare list", async () => {
    const user = setup();
    show({ ...FILTERS, q: "x" });
    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(push).toHaveBeenCalledWith("/settings/audit");
  });
});
