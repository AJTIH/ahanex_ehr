// @vitest-environment jsdom
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isChecked, isDisabled } from "../../../../test-support/dom.js";
import { PermissionMatrix } from "@/features/role/components/permission-matrix";

const PERMISSIONS = [
  { id: 1, code: "SETTINGS.ACCESS", module: "MODULE", description: "Open Settings" },
  { id: 2, code: "USER.VIEW", module: "USER", description: "View users" },
  { id: 3, code: "USER.ADD", module: "USER", description: "Create users" },
  { id: 4, code: "USER.EDIT", module: "USER", description: "Edit users" },
  { id: 5, code: "ROLE.VIEW", module: "ROLE", description: "View roles" },
  { id: 6, code: "ROLE.EDIT", module: "ROLE", description: "Edit roles" },
  { id: 7, code: "BIS.FETCH.RUN", module: "BIS", description: "Run a fetch" },
  { id: 8, code: "SESSION.REVOKE", module: "AUTH", description: "Revoke sessions" },
  { id: 9, code: "WIDGET.VIEW", module: "WIDGET", description: "View widgets" },
];

function Harness({ initial = [], disabled = false, spy }) {
  const [value, setValue] = useState(initial);
  return (
    <PermissionMatrix
      permissions={PERMISSIONS}
      value={value}
      disabled={disabled}
      onChange={(next) => {
        spy?.(next);
        setValue(next);
      }}
    />
  );
}

const box = (name) => screen.getByRole("checkbox", { name });

describe("PermissionMatrix", () => {
  it("groups menus under their module, in the navigation order", () => {
    render(<Harness />);
    const titles = screen.getAllByRole("button", { expanded: true }).map((b) => b.textContent.replace(/\d+ of \d+/, "").trim());
    expect(titles).toEqual(["BIS", "Settings", "Other"]);
  });

  it("shows Users and Roles menus under Settings & Master", () => {
    render(<Harness />);
    expect(screen.getByText("Users")).toBeTruthy();
    expect(screen.getByText("Roles")).toBeTruthy();
    expect(screen.getByText("BIS data fetch")).toBeTruthy();
  });

  it("puts Access, View, Add, Edit, Run first and other actions after them", () => {
    render(<Harness />);
    const header = screen.getByText("Module / menu").parentElement;
    const labels = [...header.querySelectorAll("label")].map((l) => l.textContent);
    expect(labels).toEqual(["Access", "View", "Add", "Edit", "Run", "Revoke"]);
  });

  it("renders a box only where the right exists", () => {
    render(<Harness />);
    expect(screen.queryByRole("checkbox", { name: /^Roles Add/ })).toBeNull();
    expect(box(/^Users Add/)).toBeTruthy();
    expect(box(/^Roles Edit/)).toBeTruthy();
  });

  it("falls back to an Other section for a menu the catalogue does not know", () => {
    render(<Harness />);
    expect(screen.getByRole("button", { name: /Other/ })).toBeTruthy();
    expect(screen.getByText("WIDGET")).toBeTruthy();
  });

  it("reflects the selected ids and reports a single change", async () => {
    const spy = vi.fn();
    const user = userEvent.setup();
    render(<Harness initial={[2]} spy={spy} />);
    expect(isChecked(box(/^Users View/))).toBe(true);
    expect(isChecked(box(/^Users Edit/))).toBe(false);

    await user.click(box(/^Users Edit/));
    expect(spy).toHaveBeenLastCalledWith(expect.arrayContaining([2, 4]));
    expect(isChecked(box(/^Users Edit/))).toBe(true);

    await user.click(box(/^Users View/));
    expect(spy.mock.lastCall[0]).not.toContain(2);
  });

  it("a module's Add column box ticks every Add right inside it and nothing else", async () => {
    const spy = vi.fn();
    const user = userEvent.setup();
    render(<Harness spy={spy} />);
    await user.click(box("Select all Add rights in Settings"));
    expect(spy.mock.lastCall[0]).toEqual([3]);
  });

  it("the header box ticks a whole column across every module", async () => {
    const spy = vi.fn();
    const user = userEvent.setup();
    render(<Harness spy={spy} />);
    await user.click(box("Select all View rights"));
    expect(spy.mock.lastCall[0].sort((a, b) => a - b)).toEqual([2, 5, 9]);
  });

  it("shows a module count and a mixed state when only some rights are ticked", () => {
    render(<Harness initial={[2]} />);
    const settings = screen.getByRole("button", { name: /^Settings/ });
    expect(settings.textContent).toContain("1 of 7");
    expect(box("Select all View rights in Settings").getAttribute("aria-checked")).toBe("mixed");
  });

  it("collapses and expands a module", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const settings = screen.getByRole("button", { name: /^Settings/ });
    await user.click(settings);
    expect(settings.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Users")).toBeNull();
    await user.click(settings);
    expect(screen.getByText("Users")).toBeTruthy();
  });

  it("disables every box for a read-only or locked role", () => {
    render(<Harness initial={[2]} disabled />);
    for (const checkbox of screen.getAllByRole("checkbox")) expect(isDisabled(checkbox)).toBe(true);
  });

  it("describes each box with its permission text", () => {
    render(<Harness />);
    expect(within(document.body).getByRole("checkbox", { name: "Users Add — Create users" })).toBeTruthy();
  });
});
