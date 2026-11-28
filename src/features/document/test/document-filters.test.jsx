// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back: vi.fn(), refresh: vi.fn() }), usePathname: () => "/doc/documents" }));

const { DocumentFilters } = await import("@/features/document/components/document-filters");

// Short lists on purpose: a list of six or more (with its "All ..." row) becomes a type-to-filter field (components/ui/select.jsx).
const ENTITIES = [{ id: 2, code: "QMT", name: "Quilon Medical Trust" }, { id: 3, code: "RMT", name: "Royal Medical Trust" }];
const MASTERS = [{ id: 10, name: "03 Land & Property" }, { id: 11, name: "15 Vehicles" }];
const GROUPS = [{ id: 5, name: "Renewal documents", needsValidity: true }, { id: 6, name: "Permanent documents", needsValidity: false }];
// What the server resolves for a URL without filters (documentFilterSchema).
const DEFAULT = { q: "", view: "ALL", entityId: null, masterId: null, groupId: null };

const show = (filters = DEFAULT) => render(<DocumentFilters filters={filters} entities={ENTITIES} masters={MASTERS} groups={GROUPS} />);
const setup = () => userEvent.setup({ pointerEventsCheck: 0 });
const select = (label) => screen.getByRole("combobox", { name: label });
async function pick(user, label, option) {
  await user.click(select(label));
  await user.click(await screen.findByRole("option", { name: option }));
}
const apply = (user) => user.click(screen.getByRole("button", { name: "Apply" }));

beforeEach(() => vi.clearAllMocks());

describe("DocumentFilters", () => {
  it("is a labelled form showing what the server resolved", () => {
    show({ q: "fire", view: "ALL", entityId: 2, masterId: 10, groupId: 5 });
    expect(screen.getByRole("form", { name: "Filter the documents" })).toBeTruthy();
    expect(screen.getByLabelText("Search").value).toBe("fire");
    expect(screen.getByLabelText("Search").maxLength).toBe(60);
    for (const label of ["Owner", "Category", "Group"]) expect(select(label)).toBeTruthy();
  });

  it("the owner list shows the short code of each trust or company", async () => {
    const user = setup();
    show();
    await user.click(select("Owner"));
    expect(await screen.findByRole("option", { name: "All owners" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "QMT" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "RMT" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Quilon Medical Trust" })).toBeNull();
  });

  it("Apply with nothing chosen goes to the bare list (the default view is not put in the URL)", async () => {
    const user = setup();
    show();
    await apply(user);
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith("/doc/documents");
  });

  it("Apply puts the trimmed search in the URL; pressing Enter in the search does the same", async () => {
    const user = setup();
    show();
    await user.type(screen.getByLabelText("Search"), "  fire noc ");
    await apply(user);
    expect(push).toHaveBeenLastCalledWith("/doc/documents?q=fire+noc");
    await user.type(screen.getByLabelText("Search"), "{Enter}");
    expect(push).toHaveBeenCalledTimes(2);
    expect(push).toHaveBeenLastCalledWith("/doc/documents?q=fire+noc");
  });

  it("a search of spaces only is left out", async () => {
    const user = setup();
    show();
    await user.type(screen.getByLabelText("Search"), "   ");
    await apply(user);
    expect(push).toHaveBeenCalledWith("/doc/documents");
  });

  it("builds the URL from every filter, and never carries a page number over", async () => {
    const user = setup();
    show();
    await user.type(screen.getByLabelText("Search"), "DOC-2026");
    await pick(user, "Owner", "RMT");
    await pick(user, "Category", "15 Vehicles");
    await pick(user, "Group", "Permanent documents");
    await apply(user);
    expect(push).toHaveBeenCalledWith("/doc/documents?q=DOC-2026&entityId=3&masterId=11&groupId=6");
    expect(push.mock.calls[0][0]).not.toMatch(/page=/);
  });

  it.each(["EXPIRING", "EXPIRED", "DRAFT", "ARCHIVED"])("Apply keeps the quick view %s (first in the URL) while changing the filters", async (view) => {
    const user = setup();
    show({ ...DEFAULT, view });
    await apply(user);
    expect(push).toHaveBeenLastCalledWith(`/doc/documents?view=${view}`);
    await pick(user, "Group", "Renewal documents");
    await apply(user);
    expect(push).toHaveBeenLastCalledWith(`/doc/documents?view=${view}&groupId=5`);
  });

  it("re-applies the filters it was given", async () => {
    const user = setup();
    show({ q: "x", view: "EXPIRED", entityId: 2, masterId: 10, groupId: 5 });
    await apply(user);
    expect(push).toHaveBeenCalledWith("/doc/documents?view=EXPIRED&q=x&entityId=2&masterId=10&groupId=5");
  });

  it('"All owners", "All categories" and "All groups" remove that filter from the URL', async () => {
    const user = setup();
    show({ q: "", view: "ALL", entityId: 2, masterId: 10, groupId: 5 });
    await pick(user, "Owner", "All owners");
    await apply(user);
    expect(push).toHaveBeenLastCalledWith("/doc/documents?masterId=10&groupId=5");
    await pick(user, "Category", "All categories");
    await apply(user);
    expect(push).toHaveBeenLastCalledWith("/doc/documents?groupId=5");
    await pick(user, "Group", "All groups");
    await apply(user);
    expect(push).toHaveBeenLastCalledWith("/doc/documents");
  });

  it("Reset goes to the bare list whatever was chosen or typed, when the view is All", async () => {
    const user = setup();
    show({ q: "fire", view: "ALL", entityId: 2, masterId: 10, groupId: 5 });
    await user.type(screen.getByLabelText("Search"), " more");
    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith("/doc/documents");
  });

  it("Reset keeps only the quick view", async () => {
    const user = setup();
    show({ q: "fire", view: "ARCHIVED", entityId: 2, masterId: 10, groupId: 5 });
    await pick(user, "Group", "Permanent documents");
    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith("/doc/documents?view=ARCHIVED");
  });

  it("Reset does not submit the form as well", async () => {
    const user = setup();
    show({ ...DEFAULT, q: "fire" });
    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(push).toHaveBeenCalledTimes(1); // one navigation, not Reset followed by Apply
  });
});
