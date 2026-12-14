// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DocMastersTable } from "@/features/doc-master/components/doc-masters-table";

const ITEMS = [
  { id: 1, campus_id: 1, code: "ACADEMIC", name: "Alpha", flag: 1, is_active: 1 },
  { id: 2, campus_id: 1, code: "LEGAL", name: "Omega", flag: 0, is_active: 0 },
];
const rowOf = (name) => within(screen.getByText(name, { selector: "span.font-medium" }).closest("tr"));
const headers = () => screen.getAllByRole("columnheader").map((th) => th.textContent.trim());

describe("DocMastersTable", () => {
  it("shows the code and Active / Inactive from is_active", () => {
    render(<DocMastersTable masterKey="streams" items={ITEMS} canManage />);
    expect(rowOf("Alpha").getAllByText("ACADEMIC").length).toBeGreaterThan(0);
    expect(rowOf("Omega").getAllByText("LEGAL").length).toBeGreaterThan(0);
    expect(rowOf("Alpha").getByText("Active")).toBeTruthy();
    expect(rowOf("Alpha").queryByText("Inactive")).toBeNull();
    expect(rowOf("Omega").getByText("Inactive")).toBeTruthy();
    expect(rowOf("Omega").queryByText("Active")).toBeNull();
  });

  it("reads is_active and flag as the database may return them (number or text)", () => {
    render(<DocMastersTable masterKey="streams" items={[{ ...ITEMS[0], flag: "1", is_active: "0" }, { ...ITEMS[1], flag: "0", is_active: "1" }]} canManage />);
    expect(rowOf("Alpha").getByText("Inactive")).toBeTruthy();
    expect(rowOf("Alpha").getByText("Yes")).toBeTruthy();
    expect(rowOf("Omega").getByText("Active")).toBeTruthy();
    expect(rowOf("Omega").getByText("No")).toBeTruthy();
  });

  it("streams have the 'Asks for institution' column with Yes / No", () => {
    render(<DocMastersTable masterKey="streams" items={ITEMS} canManage />);
    expect(headers()).toEqual(["Name", "Code", "Asks for institution", "Status", ""]);
    expect(rowOf("Alpha").getByText("Yes")).toBeTruthy();
    expect(rowOf("Omega").getByText("No")).toBeTruthy();
  });

  it("groups have the 'Validity dates' column", () => {
    render(<DocMastersTable masterKey="groups" items={ITEMS} canManage />);
    expect(headers()).toEqual(["Name", "Code", "Validity dates", "Status", ""]);
    expect(rowOf("Alpha").getByText("Yes")).toBeTruthy();
  });

  it("trusts and companies have no flag column, even if a row carries a flag", () => {
    render(<DocMastersTable masterKey="legal-entities" items={ITEMS} canManage />);
    expect(headers()).toEqual(["Name", "Code", "Status", ""]);
    expect(screen.queryByText("Yes")).toBeNull();
    expect(screen.queryByText("No")).toBeNull();
  });

  it("labels the row link Edit or View by permission, and points at the list's own edit page", () => {
    const { unmount } = render(<DocMastersTable masterKey="streams" items={ITEMS} canManage />);
    expect(screen.getByRole("link", { name: "Edit Omega" }).getAttribute("href")).toBe("/settings/doc/streams/2/edit");
    expect(screen.queryByRole("link", { name: "View Omega" })).toBeNull();
    unmount();

    const viewer = render(<DocMastersTable masterKey="streams" items={ITEMS} canManage={false} />);
    expect(screen.getByRole("link", { name: "View Omega" }).getAttribute("href")).toBe("/settings/doc/streams/2/edit");
    expect(screen.queryByRole("link", { name: /^Edit / })).toBeNull();
    viewer.unmount();

    render(<DocMastersTable masterKey="legal-entities" items={ITEMS} canManage />);
    expect(screen.getByRole("link", { name: "Edit Alpha" }).getAttribute("href")).toBe("/settings/doc/legal-entities/1/edit");
  });

  it("has All / Active / Inactive tabs with counts and filters by them", async () => {
    const user = userEvent.setup();
    render(<DocMastersTable masterKey="streams" items={ITEMS} canManage />);
    expect(screen.getByRole("tab", { name: /All\s*2/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /^Active\s*1/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Inactive\s*1/ })).toBeTruthy();

    await user.click(screen.getByRole("tab", { name: /Inactive/ }));
    expect(screen.queryByText("Alpha", { selector: "span.font-medium" })).toBeNull();
    expect(screen.getByText("Omega", { selector: "span.font-medium" })).toBeTruthy();

    await user.click(screen.getByRole("tab", { name: /^Active/ }));
    expect(screen.getByText("Alpha", { selector: "span.font-medium" })).toBeTruthy();
    expect(screen.queryByText("Omega", { selector: "span.font-medium" })).toBeNull();
  });

  it("searches by name or code", async () => {
    const user = userEvent.setup();
    render(<DocMastersTable masterKey="streams" items={ITEMS} canManage />);
    await user.type(screen.getByPlaceholderText("Search streams..."), "legal");
    expect(screen.queryByText("Alpha", { selector: "span.font-medium" })).toBeNull();
    expect(screen.getByText("Omega", { selector: "span.font-medium" })).toBeTruthy();
  });

  it("says so when the list, or the chosen tab, is empty", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<DocMastersTable masterKey="legal-entities" items={[]} canManage />);
    expect(screen.getByText("No trusts and companies yet — add one to get started.")).toBeTruthy();
    unmount();

    render(<DocMastersTable masterKey="groups" items={[ITEMS[0]]} canManage />);
    await user.click(screen.getByRole("tab", { name: /Inactive/ }));
    expect(screen.getByText("No inactive groups.")).toBeTruthy();
  });
});
