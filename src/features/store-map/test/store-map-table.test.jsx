// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { StoreMapTable } from "@/features/store-map/components/store-map-table";

const ROWS = [
  { moduleCode: "PHARMACY", label: "Pharmacy", stores: [{ departmentId: 1, departmentName: "Main Pharmacy", isDefault: true }] },
  { moduleCode: "PURCHASE", label: "Purchase", stores: [] },
];

describe("StoreMapTable", () => {
  it("shows each module with its stores, and says when none is mapped", () => {
    render(<StoreMapTable rows={ROWS} canEdit />);
    expect(screen.getByText("Pharmacy")).toBeTruthy();
    expect(screen.getAllByText("Main Pharmacy").length).toBeGreaterThan(0);
    expect(screen.getByText("No store mapped yet")).toBeTruthy();
  });

  it("labels the row link Edit or View by permission", () => {
    const { unmount } = render(<StoreMapTable rows={ROWS} canEdit />);
    expect(screen.getByRole("link", { name: "Edit Pharmacy" }).getAttribute("href")).toBe("/settings/inventory/store-map/PHARMACY/edit");
    unmount();
    render(<StoreMapTable rows={ROWS} canEdit={false} />);
    expect(screen.getByRole("link", { name: "View Pharmacy" })).toBeTruthy();
  });
});
